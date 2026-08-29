const http = require( "http" )
const https = require( "https")
//const url = require( "url" )

module.exports = {
	request: function request( params, postData = null ) {
		return new Promise( ( resolve, reject ) => {
			let requestParams = Object.assign( {}, params )
			let timeout = requestParams.timeout
			let maxResponseSize = requestParams.maxResponseSize
			delete requestParams.timeout
			delete requestParams.maxResponseSize

			let lib = http
			if ( requestParams.host.startsWith( "https://" ) )
			{
				requestParams.host = requestParams.host.replace( "https://", "" )
				lib = https
			}

			let settled = false
			let timeoutHandle
			let finishResolve = value => {
				if ( settled )
					return

				settled = true
				if ( timeoutHandle )
					clearTimeout( timeoutHandle )
				resolve( value )
			}
			let finishReject = ex => {
				if ( settled )
					return

				settled = true
				if ( timeoutHandle )
					clearTimeout( timeoutHandle )
				reject( ex )
			}

			let req = lib.request( requestParams, reqResult => {
				if ( reqResult.statusCode < 200 || reqResult.statusCode >= 300) 
				{
					finishReject( new Error( `HTTP request failed with status ${reqResult.statusCode}` ) )
					reqResult.destroy()
					req.destroy()
					return
				}
				
				let data = []
				let responseSize = 0
				reqResult.on( "data", c => {
					responseSize += c.length
					if ( maxResponseSize && responseSize > maxResponseSize )
					{
						let ex = new Error( "HTTP response exceeded the maximum size" )
						finishReject( ex )
						reqResult.destroy()
						req.destroy()
						return
					}

					data.push( c )
				})
				reqResult.on( "end", _ => finishResolve( Buffer.concat( data ) ) )
				reqResult.on( "error", finishReject )
			});

			if ( timeout )
			{
				timeoutHandle = setTimeout( () => {
					let ex = new Error( "HTTP request timed out" )
					finishReject( ex )
					req.destroy()
				}, timeout )
			}
			
			req.on( "error", finishReject )
			
			if ( postData )
				req.write( postData )
				
			req.end()
		})
	}
}
