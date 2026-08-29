const dns = require( "dns" ).promises
const net = require( "net" )
const { URL } = require( "url" )

const BLOCKED_PUBLIC_HOST_LABELS = new Set( [ "gov" ] )
const DNS_LOOKUP_TIMEOUT = 3000

function IsBlockedPublicHost( host )
{
	if ( net.isIP( host ) )
		return false

	return host.toLowerCase().replace( /\.$/, "" ).split( "." ).some( label => BLOCKED_PUBLIC_HOST_LABELS.has( label ) )
}

function ParsePublicHost( value, fallback )
{
	let host = value === undefined ? fallback : value
	if ( typeof host != "string" || host.length == 0 || host.length > 253 || host.trim() != host )
		return null

	if ( net.isIP( host ) )
		return host

	if ( host.startsWith( "[" ) && host.endsWith( "]" ) )
	{
		let unwrappedHost = host.substring( 1, host.length - 1 )
		if ( net.isIP( unwrappedHost ) )
			return unwrappedHost
	}

	if ( /[\\/@?#\s]/.test( host ) )
		return null

	try
	{
		let parsedHost = new URL( `http://${host}` )
		if ( parsedHost.username || parsedHost.password || parsedHost.port || parsedHost.pathname != "/" || parsedHost.search || parsedHost.hash )
			return null

		if ( IsBlockedPublicHost( parsedHost.hostname ) )
			return null

		return parsedHost.hostname
	}
	catch ( ex )
	{
		return null
	}
}

function ParsePublicAuthPort( value, fallback )
{
	let port = Number( value === undefined ? fallback : value )
	if ( !Number.isInteger( port ) || port < 1 || port > 65535 )
		return null

	return port
}

function NormalizeIpAddress( address )
{
	let normalizedAddress = address.toLowerCase()
	if ( normalizedAddress.startsWith( "::ffff:" ) )
	{
		let mappedAddress = normalizedAddress.substring( 7 )
		if ( net.isIP( mappedAddress ) == 4 )
			return mappedAddress
	}

	return normalizedAddress
}

function IsPublicAddress( address )
{
	let normalizedAddress = NormalizeIpAddress( address )
	let addressFamily = net.isIP( normalizedAddress )
	if ( addressFamily == 4 )
	{
		let octets = normalizedAddress.split( "." ).map( Number )
		return !( octets[ 0 ] == 0
			|| octets[ 0 ] == 10
			|| octets[ 0 ] == 127
			|| octets[ 0 ] >= 224
			|| ( octets[ 0 ] == 100 && octets[ 1 ] >= 64 && octets[ 1 ] <= 127 )
			|| ( octets[ 0 ] == 169 && octets[ 1 ] == 254 )
			|| ( octets[ 0 ] == 172 && octets[ 1 ] >= 16 && octets[ 1 ] <= 31 )
			|| ( octets[ 0 ] == 192 && octets[ 1 ] == 0 && ( octets[ 2 ] == 0 || octets[ 2 ] == 2 ) )
			|| ( octets[ 0 ] == 192 && octets[ 1 ] == 168 )
			|| ( octets[ 0 ] == 198 && ( octets[ 1 ] == 18 || octets[ 1 ] == 19 || ( octets[ 1 ] == 51 && octets[ 2 ] == 100 ) ) )
			|| ( octets[ 0 ] == 203 && octets[ 1 ] == 0 && octets[ 2 ] == 113 ) )
	}

	if ( addressFamily == 6 )
	{
		if ( normalizedAddress == "::" || normalizedAddress == "::1" || normalizedAddress.startsWith( "::ffff:" ) )
			return false

		let firstGroup = parseInt( normalizedAddress.split( ":" )[ 0 ], 16 )
		return firstGroup >= 0x2000 && firstGroup <= 0x3fff && !normalizedAddress.startsWith( "2001:db8:" )
	}

	return false
}

function AsyncLookupHost( host )
{
	return new Promise( ( resolve, reject ) => {
		let settled = false
		let finish = ( callback, value ) => {
			if ( settled )
				return

			settled = true
			clearTimeout( timeoutHandle )
			callback( value )
		}
		let timeoutHandle = setTimeout( () => finish( reject, new Error( "DNS lookup timed out" ) ), DNS_LOOKUP_TIMEOUT )

		dns.lookup( host, { all: true, verbatim: true } )
			.then( addresses => finish( resolve, addresses ) )
			.catch( ex => finish( reject, ex ) )
	})
}

async function AsyncResolvePublicAddress( host, sourceIp )
{
	let addresses
	try
	{
		if ( net.isIP( host ) )
			addresses = [ { address: host } ]
		else
			addresses = await AsyncLookupHost( host )
	}
	catch ( ex )
	{
		return null
	}

	if ( !addresses.length )
		return null

	let normalizedSourceIp = NormalizeIpAddress( sourceIp )
	let resolvedAddresses = []
	for ( let address of addresses )
	{
		let resolvedAddress = NormalizeIpAddress( address.address )
		if ( resolvedAddress != normalizedSourceIp && !IsPublicAddress( resolvedAddress ) )
			return null

		resolvedAddresses.push( resolvedAddress )
	}

	return resolvedAddresses[ 0 ]
}

function GetHostHeader( host, port )
{
	let formattedHost = net.isIP( host ) == 6 ? `[${host}]` : host
	return `${formattedHost}:${port}`
}

module.exports = {
	ParsePublicHost: ParsePublicHost,
	ParsePublicAuthPort: ParsePublicAuthPort,
	AsyncResolvePublicAddress: AsyncResolvePublicAddress,
	GetHostHeader: GetHostHeader
}
