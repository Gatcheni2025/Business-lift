import checkout_policy as cp
original="""# Exact original security policy on every other URL.
map $request_uri $teyza_organic_image_csp_1 {
    default "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
    ~^/products/ "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://gadgetgyz.com/wp-content/uploads/; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
}
"""
def checkout_csp(doc):
    s=cp.patch(original,doc)
    assert ''.join(l for l in s.splitlines(True) if '/products/order/' not in l)==original
    policy=s.splitlines()[3].split('"')[3]
    assert "'unsafe-inline'" not in policy.split('script-src')[1].split(';')[0]
    return policy
