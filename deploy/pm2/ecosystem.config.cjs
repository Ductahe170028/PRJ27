// PM2 process definition for the release layout in deploy/bin/lib.sh.
// CommonJS on purpose: the root package.json is "type": "module".
// No secrets here: API keys live in /opt/gamecreator/shared/api.env, which every
// release links to apps/api/.env (dotenv reads it from the working directory).
const root = process.env.GC_ROOT || '/opt/gamecreator';

module.exports = {
  apps: [{
    name: 'gamecreator-api',
    cwd: `${root}/current/apps/api`,
    script: 'dist/server.js',
    exec_mode: 'fork',
    instances: 1,                 // rate limits and the AI queue live in memory: exactly one instance
    autorestart: true,
    kill_timeout: 10000,          // server.ts force-exits after 8 s
    max_memory_restart: '1G',     // provisional guard, not measured (see deploy/README.md, G.2)
    env: {
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      PORT: '3001',
      TRUST_PROXY: 'loopback',
    },
  }],
};
