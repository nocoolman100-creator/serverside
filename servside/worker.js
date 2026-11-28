export default {
  async fetch(req) {
    const target = new URL(req.url).searchParams.get('url');
    if (!target) return new Response('missing url', { status: 400 });
    if (!/^https:\/\/(apis|games|thumbnails)\.roblox\.com\//.test(target))
      return new Response('host not allowed', { status: 403 });
    const r = await fetch(target, { headers: { accept: 'application/json' } });
    return new Response(r.body, { status: r.status, headers: {
      'content-type': 'application/json',
      'access-control-allow-origin': '*',
      'cache-control': 'max-age=5'
    }});
  }
}