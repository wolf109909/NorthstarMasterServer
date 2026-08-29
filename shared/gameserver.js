const crypto = require( 'crypto' )

class GameServer
{
	// string name
	// string description
	// int playerCount
	// int maxPlayers
	// string map
	// string playlist
	
	// string ip (request source used for ownership checks)
	// int port
	// int authPort
	// string publicHost
	// int publicAuthPort
	// string publicAddress
	
	// bool hasPassword
	// string password

	// object modInfo
	// object pdiff
	
	constructor( nameOrServer, description, playerCount, maxPlayers, map, playlist, ip, port, authPort, password = "", modInfo = {}, publicHost = ip, publicAuthPort = authPort, publicAddress = publicHost )
	{
		if ( nameOrServer instanceof( GameServer ) ) // copy constructor
		{
			this.lastHeartbeat = nameOrServer.lastHeartbeat
			
			this.id = nameOrServer.id
			this.serverAuthToken = nameOrServer.serverAuthToken
			this.updateValues( nameOrServer.name, nameOrServer.description, nameOrServer.playerCount, nameOrServer.maxPlayers, nameOrServer.map, nameOrServer.playlist, nameOrServer.ip, nameOrServer.port, nameOrServer.authPort, nameOrServer.password, nameOrServer.modInfo, nameOrServer.publicHost, nameOrServer.publicAuthPort, nameOrServer.publicAddress )
		}
		else // normal constructor
		{
			this.lastHeartbeat = Date.now()
			
			this.id = crypto.randomBytes(16).toString( "hex" )
			this.serverAuthToken = crypto.randomBytes(16).toString( "hex" )
			this.updateValues( nameOrServer, description, playerCount, maxPlayers, map, playlist, ip, port, authPort, password, modInfo, publicHost, publicAuthPort, publicAddress )
		}
	}

	updateValues( name, description, playerCount, maxPlayers, map, playlist, ip, port, authPort, password, modInfo, publicHost = ip, publicAuthPort = authPort, publicAddress = publicHost )
	{
		this.name = name
		this.description = description
		this.playerCount = playerCount
		this.maxPlayers = maxPlayers
		this.map = map
		this.playlist = playlist
		
		this.ip = ip
		this.port = port
		this.authPort = authPort
		this.publicHost = publicHost
		this.publicAuthPort = publicAuthPort
		this.publicAddress = publicAddress
		
		this.hasPassword = false
		
		if ( !!password )
		{
			this.password = password
			this.hasPassword = true
		}

		// restrict modinfo keys
		this.modInfo = { Mods:[] }
		for ( let mod of modInfo.Mods )
			this.modInfo.Mods.push( { Name: mod.Name || "", Version: mod.Version || "0.0.0", RequiredOnClient: mod.RequiredOnClient || false, Pdiff: mod.Pdiff || null } )
	}
}

let gameServers = {}

module.exports = {
	GameServer: GameServer,
	
	GetGameServers: function() { return gameServers },
	AddGameServer: function( gameserver ) { gameServers[ gameserver.id ] = gameserver },
	RemoveGameServer: function( gameserver ) { delete gameServers[ gameserver.id ] }
}
