const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const path = require('node:path');

const override = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname, 'clash-party-override.js'), 'utf8'), override);
const config = override.main({ rules: ['MATCH,DIRECT'], proxies: [] });
assert.equal(config['find-process-mode'], 'always');
assert.equal(config.rules[0], 'DOMAIN-SUFFIX,cyou-inc.com,DIRECT');
const processIndex = config.rules.indexOf('PROCESS-NAME,ChatGPT.exe,VPS-ChatGPT');
for (const rule of [
  'IP-CIDR,10.0.0.0/8,DIRECT,no-resolve',
  'IP-CIDR,127.0.0.0/8,DIRECT,no-resolve',
  'IP-CIDR,172.16.0.0/12,DIRECT,no-resolve',
  'IP-CIDR,192.168.0.0/16,DIRECT,no-resolve',
  'IP-CIDR6,fc00::/7,DIRECT,no-resolve',
  'IP-CIDR6,fe80::/10,DIRECT,no-resolve',
  'IP-CIDR6,::1/128,DIRECT,no-resolve'
]) {
  assert.ok(config.rules.indexOf(rule) > 0 && config.rules.indexOf(rule) < processIndex);
}
assert.ok(processIndex < config.rules.indexOf('DOMAIN-SUFFIX,chatgpt.com,VPS-ChatGPT'));
for (const rule of [
  "PROCESS-NAME,Antigravity.exe,VPS-ChatGPT",
  "PROCESS-PATH-WILDCARD,*\\antigravity\\resources\\bin\\language_server.exe,VPS-ChatGPT",
  "DOMAIN-SUFFIX,antigravity.google,VPS-ChatGPT",
  "DOMAIN-SUFFIX,accounts.google.com,VPS-ChatGPT",
  "DOMAIN-SUFFIX,googleapis.com,VPS-ChatGPT"
]) {
  assert.ok(config.rules.indexOf(rule) > processIndex && config.rules.indexOf(rule) < config.rules.indexOf('MATCH,DIRECT'), rule);
}
assert.equal(config.rules.at(-2), 'DOMAIN-SUFFIX,freesound.org,DIRECT');
assert.equal(config.rules.at(-1), 'MATCH,DIRECT');
assert.equal(config.proxies.find(x => x.name === 'VPS-ChatGPT')['dialer-proxy'], 'VPS-Hop');
const listener = config.listeners.find(x => x.name === 'concept-generator-vps');
assert.deepEqual(JSON.parse(JSON.stringify(listener)), {
  name: 'concept-generator-vps', type: 'mixed', listen: '127.0.0.1', port: 17899,
  proxy: 'VPS-ChatGPT', udp: false
});
const existingListeners = override.main({ listeners: [
  { name: 'other', port: 18888 }, { name: 'concept-generator-vps', proxy: 'DIRECT' }
] }).listeners;
assert.equal(existingListeners.filter(x => x.name === 'concept-generator-vps').length, 1);
assert.equal(existingListeners.find(x => x.name === 'concept-generator-vps').proxy, 'VPS-ChatGPT');
assert.equal(existingListeners.find(x => x.name === 'other').port, 18888);

const attempts = [];
const server = new EventEmitter();
server.listen = () => {};
const context = vm.createContext({
  require: name => ({
    net: { connect: dest => {
      attempts.push(dest);
      const socket = new EventEmitter();
      socket.destroy = () => {};
      socket.pipe = () => {};
      socket.write = () => {};
      queueMicrotask(() => socket.emit('error', new Error('simulated upstream loss')));
      return socket;
    } },
    http: { createServer: () => server, request: () => { throw new Error('Unexpected HTTP connection'); } },
    fs: { appendFileSync: () => {} }, path
  }[name]),
  __dirname, URL, setTimeout, clearTimeout, console
});
vm.runInContext(fs.readFileSync(path.join(__dirname, 'proxy-fallback.js'), 'utf8'), context);
const domains = config.rules.filter(x => x.startsWith('DOMAIN-SUFFIX,') && x.endsWith(',VPS-ChatGPT'))
  .map(x => x.split(',')[1]);
for (const host of domains) {
  assert.equal(context.requiresVps(host), true);
  assert.equal(context.requiresVps('SUB.' + host.toUpperCase() + '.'), true);
}
assert.equal(context.requiresVps('chatgpt.com.evil.example'), false);
assert.equal(context.requiresVps('notchatgpt.com'), false);
assert.equal(context.requiresVps('example.com'), false);

async function connect(upstreamHealthy) {
  context.upstreamAlive = () => Promise.resolve(upstreamHealthy);
  attempts.length = 0;
  const client = new EventEmitter();
  let response = '';
  client.end = text => { response += text; };
  client.destroy = () => {};
  context.handleConnect({ url: 'chatgpt.com:443', headers: {} }, client, Buffer.alloc(0));
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.match(response, /502/);
  assert.equal(attempts.length, upstreamHealthy ? 1 : 0);
  assert.ok(attempts.every(x => x.host === '127.0.0.1' && x.port === 7890));
}
(async () => {
  await connect(false);
  await connect(true); // Health probe passed, but the next upstream connection fails.
  context.upstreamAlive = () => Promise.resolve(false);
  let status;
  let body;
  context.handleHttp({ url: 'http://api.openai.com/test' }, {
    writeHead: value => { status = value; }, end: value => { body = value; }
  });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(status, 502);
  assert.match(body, /direct fallback blocked/);
  console.log('PASS: intranet before process rules, protected-domain parity, HTTPS outage/race, HTTP outage; no direct dial.');
})().catch(error => { console.error(error); process.exitCode = 1; });
