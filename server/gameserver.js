const path = require( "path" )
const crypto = require( "crypto" )
const { GameServer, GetGameServers, AddGameServer, RemoveGameServer } = require( path.join( __dirname, "../shared/gameserver.js" ) )
const asyncHttp = require( path.join( __dirname, "../shared/asynchttp.js" ) ) 
const pjson = require( path.join( __dirname, "../shared/pjson.js" ) )
const { ParsePublicHost, ParsePublicAuthPort, AsyncResolvePublicAddress, GetHostHeader } = require( path.join( __dirname, "../shared/publicendpoint.js" ) )
const Filter = require('bad-words')
let filter = new Filter();

const VERIFY_STRING = "I am a northstar server!"
const UPDATABLE_SERVER_KEYS = new Set( [ "name", "description", "playerCount", "maxPlayers", "map", "playlist", "password" ] )

async function AsyncVerifyServer( host, address, port )
{
	try
	{
		let authServerResponse = await asyncHttp.request( {
			method: "GET",
			host: address,
			port: port,
			path: "/verify",
			headers: { Host: GetHostHeader( host, port ) },
			timeout: 5000,
			maxResponseSize: 64
		})

		return authServerResponse && authServerResponse.toString() == VERIFY_STRING
	}
	catch ( ex )
	{
		return false
	}
}

async function SharedTryAddServer( request )
{
	// check server's verify endpoint on their auth server, make sure it's fine
	// in the future we could probably check the server's connect port too, with a c2s_connect packet or smth, but atm this is good enough

	let hasValidModInfo = true
	let modInfo
	
	if ( request.isMultipart() )
	{
		try
		{
			modInfo = JSON.parse( ( await ( await request.file() ).toBuffer() ).toString() )
			hasValidModInfo = Array.isArray( modInfo.Mods )
		}
		catch ( ex ) {}
	}

	// pdiff stuff
	if ( modInfo && modInfo.Mods )
	{
		for ( let mod of modInfo.Mods )
		{
			if ( !!mod.pdiff )
			{
				try
				{
					let pdiffHash = crypto.createHash( "sha1" ).update( mod.pdiff ).digest( "hex" )
					mod.pdiff = pjson.ParseDefinitionDiffs( mod.pdiff )
					mod.pdiff.hash = pdiffHash
				}
				catch ( ex ) 
				{
					mod.pdiff = null
				}
			}
		}
	}

	let playerCount = request.query.playerCount || 0
	if ( typeof playerCount == 'string' )
		playerCount = parseInt( playerCount )

	if ( typeof request.query.maxPlayers == 'string' )
		request.query.maxPlayers = parseInt( request.query.maxPlayers )

	if ( typeof request.query.port == 'string' )
		request.query.port = parseInt( request.query.port )

	if ( typeof request.query.authPort == 'string' )
		request.query.authPort = parseInt( request.query.authPort ) 

	let publicHost = ParsePublicHost( request.query.public_host, request.ip )
	let publicAuthPort = ParsePublicAuthPort( request.query.public_auth_port, request.query.authPort )
	let publicAddress = publicHost ? await AsyncResolvePublicAddress( publicHost, request.ip ) : null
	if ( !publicHost || !publicAuthPort || !publicAddress || !( await AsyncVerifyServer( publicHost, publicAddress, publicAuthPort ) ) )
		return { success: false }

	let name = filter.clean( request.query.name )
	let description = request.query.description == "" ? "" : filter.clean( request.query.description )
	let newServer = new GameServer( name, description, playerCount, request.query.maxPlayers, request.query.map, request.query.playlist, request.ip, request.query.port, request.query.authPort, request.query.password, modInfo, publicHost, publicAuthPort, publicAddress )
	AddGameServer( newServer )

	return {
		success: true,
		id: newServer.id,
		serverAuthToken: newServer.serverAuthToken
	}
}

module.exports = ( fastify, opts, done ) => {
	fastify.register( require( "fastify-multipart" ) )

	// exported routes
	
	// POST /server/add_server
	// adds a gameserver to the server list
	fastify.post( '/server/add_server', 
	{
		schema: {
			querystring: {
				port: { type: "integer" }, // the port the gameserver is being hosted on ( for connect )
				authPort: { type: "integer" }, // the port the server's http auth server is being hosted on
				name: { type: "string" }, // the name of the server
				description: { type: "string" }, // the description of the server
				map: { type: "string" }, // the map the server is on
				playlist: { type: "string" }, // the playlist the server is using
				maxPlayers: { type: "integer" }, // the maximum number of players the server accepts
				password: { type: "string" }, // the server's password, if 0 length, the server does not accept a password
				public_host: { type: "string", minLength: 1, maxLength: 253 }, // optional public hostname or IP advertised to clients
				public_auth_port: { type: "integer", minimum: 1, maximum: 65535 } // optional public port for the server's HTTP auth server
			}
		}
	},
	async ( request, reply ) => {
		return SharedTryAddServer( request )
	})
	
	// POST /server/heartbeat
	// refreshes a gameserver's last heartbeat time, gameservers are removed after 30 seconds without a heartbeat
	fastify.post( '/server/heartbeat',
	{
		schema: {
			querystring: {
				id: { type: "string" }, // the id of the server sending this message
				playerCount: { type: "integer" }
			}
		}
	},
	async ( request, reply ) => {
		let server = GetGameServers()[ request.query.id ]
		// dont update if the server doesnt exist, or the server isnt the one sending the heartbeat
		if ( !server || request.ip != server.ip || !request.query.id )// remove !request.playerCount as if playercount==0 it will trigger skip heartbeat update
		{
			return null
		}
		
		else								// Added else so update heartbeat will trigger,Have to add the brackets for me to work for some reason
		{
			server.lastHeartbeat = Date.now()
			server.playerCount = request.query.playerCount
			return null
		}
	})
	
	// POST /server/update_values
	// updates values shown on the server list, such as map, playlist, or player count
	// no schema for this one, since it's fully dynamic and fastify doesnt do optional params
	fastify.post( '/server/update_values', async ( request, reply ) => {
		if ( !( "id" in request.query ) )
			return null
		
		let server = GetGameServers()[ request.query.id ]

		// if server doesn't exist, try adding it
		if ( !server )
		{
			return SharedTryAddServer( request )
		}
		else if ( request.ip != server.ip ) // dont update if the server isnt the one sending the heartbeat
			return null

		let hasPublicHost = Object.prototype.hasOwnProperty.call( request.query, "public_host" )
		let hasPublicAuthPort = Object.prototype.hasOwnProperty.call( request.query, "public_auth_port" )
		let hasLegacyAuthPort = Object.prototype.hasOwnProperty.call( request.query, "authPort" )
		let currentPublicHost = server.publicHost || server.ip
		let currentPublicAuthPort = server.publicAuthPort || server.authPort
		let legacyAuthPort = ParsePublicAuthPort( request.query.authPort, server.authPort )
		if ( hasLegacyAuthPort && !legacyAuthPort )
			return { success: false }

		let requestedPublicAuthPort = hasPublicAuthPort ? request.query.public_auth_port : undefined
		if ( !hasPublicAuthPort && hasLegacyAuthPort && legacyAuthPort != server.authPort && currentPublicAuthPort == server.authPort )
			requestedPublicAuthPort = legacyAuthPort

		let publicHost = ParsePublicHost( request.query.public_host, currentPublicHost )
		let publicAuthPort = ParsePublicAuthPort( requestedPublicAuthPort, currentPublicAuthPort )
		if ( !publicHost || !publicAuthPort )
			return { success: false }

		let updatesPublicEndpoint = publicHost != currentPublicHost || publicAuthPort != currentPublicAuthPort
		let hasValidServerAuthToken = request.query.serverAuthToken == server.serverAuthToken
		let refreshesPublicEndpoint = ( hasPublicHost || hasPublicAuthPort ) && hasValidServerAuthToken
		if ( updatesPublicEndpoint && !hasValidServerAuthToken )
			return { success: false }

		if ( updatesPublicEndpoint || refreshesPublicEndpoint )
		{
			let publicAddress = publicHost ? await AsyncResolvePublicAddress( publicHost, request.ip ) : null
			if ( !publicHost || !publicAuthPort || !publicAddress || !( await AsyncVerifyServer( publicHost, publicAddress, publicAuthPort ) ) )
				return { success: false }

			server.publicHost = publicHost
			server.publicAuthPort = publicAuthPort
			server.publicAddress = publicAddress
		}

		if ( hasLegacyAuthPort )
			server.authPort = legacyAuthPort

		// update heartbeat
		server.lastHeartbeat = Date.now()
		
		for ( let key of Object.keys( request.query ) )
		{
			if ( !UPDATABLE_SERVER_KEYS.has( key ) || request.query[ key ].length >= 512 )
				continue
			
			if ( key == "playerCount" || key == "maxPlayers" )
			{
				server[ key ] = parseInt( request.query[ key ] )
			}
			else if ( key == "password" )
			{
				server.password = request.query.password
				server.hasPassword = !!request.query.password
			}
			else						//i suppose maybe add the brackets here to as upper one works with it. but actually its fine not to i guess.
			{
				server[ key ] = request.query[ key ]
			}
		}
		
		return null
	})
	
	// DELETE /server/remove_server 
	// removes a gameserver from the server list
	fastify.delete( '/server/remove_server',
	{
		schema: {
			querystring: {
				id: { type: "string" }
			}
		}
	},
	async ( request, reply ) => {
		let server = GetGameServers()[ request.query.id ]
		// dont remove if the server doesnt exist, or the server isnt the one sending the heartbeat
		if ( !server || request.ip != server.ip )
			return null
		
		RemoveGameServer( server )
		return null
	})
	
	done()
}
