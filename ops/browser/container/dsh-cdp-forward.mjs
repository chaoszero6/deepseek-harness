// DSH browser plumbing: forward the container's eth0:9223 to Chrome's
// loopback DevTools port (9222) so the DSH host can reach the browser.
// Chrome 136+ binds DevTools to loopback regardless of
// --remote-debugging-address, hence this forwarder.
import net from 'node:net';

const LISTEN_PORT = 9223;
const TARGET_HOST = '127.0.0.1';
const TARGET_PORT = 9222;

net.createServer((client) => {
  const up = net.connect(TARGET_PORT, TARGET_HOST);
  client.pipe(up).pipe(client);
  const done = () => { client.destroy(); up.destroy(); };
  client.on('error', done);
  up.on('error', done);
}).listen(LISTEN_PORT, '0.0.0.0', () => {
  console.log(`dsh-cdp-forward: :${LISTEN_PORT} -> ${TARGET_HOST}:${TARGET_PORT}`);
});
