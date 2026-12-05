# Teyza discovery on the former PHP host

Current clients use the independent directory served by the Teyza Firebase function. If an older PHP discovery hostname is still in service, install all three files from the tested `teyza-directory-php-compatibility` artifact together in its existing `api/` directory.

The search endpoint redirects GET requests with valid South African coordinates to the fixed Teyza `directory-search` URL. Clients must follow HTTPS redirects. The directory returns source-labelled public listings and the legacy count and category fields. The photo endpoint returns HTTP 410 locally. The package uses no Google credentials. Merchant-uploaded photos are served separately.

To verify the PHP installation before the directory is live, inspect the search response without following the redirect. Its Location must identify the independent Teyza route. The retired photo endpoint must return 410. The GitHub workflow tests both behaviours on localhost.
