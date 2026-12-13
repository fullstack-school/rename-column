import http from 'node:http';
import { createUser, getUser, renameUser } from './users.js';

async function body(req) {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  return raw ? JSON.parse(raw) : {};
}

http
  .createServer(async (req, res) => {
    const send = (status, data) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    try {
      const match = req.url.match(/^\/users\/(\d+)$/);
      if (req.method === 'POST' && req.url === '/users') {
        const { email, display_name: displayName } = await body(req);
        return send(201, await createUser(email, displayName));
      }
      if (match && req.method === 'GET') {
        const user = await getUser(Number(match[1]));
        return user ? send(200, user) : send(404, { error: 'not found' });
      }
      if (match && req.method === 'PATCH') {
        const { display_name: displayName } = await body(req);
        const user = await renameUser(Number(match[1]), displayName);
        return user ? send(200, user) : send(404, { error: 'not found' });
      }
      send(404, { error: 'not found' });
    } catch (err) {
      console.error(err);
      send(500, { error: 'internal error' });
    }
  })
  .listen(process.env.PORT ?? 3000);
