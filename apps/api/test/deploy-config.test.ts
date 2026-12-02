// Static checks of the files in deploy/. They cannot replace `nginx -t` or the
// live checks in deploy/README.md, but they stop silent drift between files.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');

/** Returns the text of the top-level `server { ... }` blocks. */
function serverBlocks(conf: string): string[] {
  const blocks: string[] = [];
  for (const match of conf.matchAll(/^server\s*\{/gm)) {
    let depth = 0; let index = match.index + match[0].length - 1;
    for (; index < conf.length; index += 1) {
      if (conf[index] === '{') depth += 1;
      if (conf[index] === '}' && --depth === 0) break;
    }
    blocks.push(conf.slice(match.index, index + 1));
  }
  return blocks;
}
const directives = (block: string) => block.split('\n').map((line) => line.replace(/#.*$/, '').trim()).filter(Boolean);

describe('deploy/nginx/gamecreator.conf', () => {
  const conf = read('deploy/nginx/gamecreator.conf');
  const [http, https] = serverBlocks(conf);
  const apiLocation = /location \^~ \/api\/ \{[\s\S]*?\n    \}/.exec(https ?? '')?.[0] ?? '';

  it('has one HTTP server that only redirects and one HTTPS server', () => {
    expect(serverBlocks(conf)).toHaveLength(2);
    const lines = directives(http!);
    expect(lines).toContain('listen 80;');
    expect(lines.join('\n')).not.toMatch(/proxy_pass|auth_basic off|root \/var\/www\/gamecreator/);
    expect(http).toContain('return 301 https://$host$request_uri;');
    expect(https).toMatch(/listen 443 ssl/);
  });

  it('requires Basic Auth for the whole HTTPS site from the server level, never switched off', () => {
    expect(directives(https!)).toContain('auth_basic "GameCreator";');
    expect(directives(https!)).toContain('auth_basic_user_file /etc/nginx/.htpasswd-gamecreator;');
    expect(conf).not.toMatch(/auth_basic\s+off/);
    // auth_basic is declared once, at server level, so every location inherits it.
    expect(https!.match(/auth_basic\s+"/g)).toHaveLength(1);
    expect(apiLocation).not.toContain('auth_basic');
  });

  it('keeps the password hash out of the repository', () => {
    expect(conf).not.toMatch(/\$apr1\$|\$2[aby]\$|\{SHA\}/);
    expect(read('.gitignore')).toMatch(/\.htpasswd/);
  });

  it('proxies every /api/ path to the loopback backend only', () => {
    expect(apiLocation).not.toBe('');
    const proxies = [...conf.matchAll(/proxy_pass\s+([^;]+);/g)].map((match) => match[1]);
    expect(proxies).toEqual(['http://127.0.0.1:3001']);
  });

  it('does not forward credentials to the backend', () => {
    expect(apiLocation).toContain('proxy_set_header Authorization "";');
    expect(apiLocation).toContain('proxy_set_header Proxy-Authorization "";');
  });

  it('clears the other forwarding headers Express could read from a client', () => {
    expect(apiLocation).toContain('proxy_set_header X-Forwarded-Host "";');
    expect(apiLocation).toContain('proxy_set_header Forwarded "";');
    expect(apiLocation).toContain('proxy_set_header X-Forwarded-Proto $scheme;');
  });

  it('overwrites the client address headers and the Host header instead of relaying client values', () => {
    expect(apiLocation).toContain('proxy_set_header X-Forwarded-For $remote_addr;');
    expect(apiLocation).toContain('proxy_set_header X-Real-IP $remote_addr;');
    expect(apiLocation).toContain('proxy_set_header Host $server_name;');
    expect(apiLocation).not.toMatch(/\$proxy_add_x_forwarded_for|\$http_x_forwarded_for|\$http_host|\$host;/);
    expect(apiLocation).not.toMatch(/Host\s+(localhost|127\.0\.0\.1)/);
  });

  it('rate limits per IP, caps connections and the request body, and answers 429', () => {
    expect(conf).toMatch(/limit_req_zone \$binary_remote_addr zone=gc_api:\w+ rate=30r\/m;/);
    expect(apiLocation).toContain('limit_req zone=gc_api burst=10 nodelay;');
    expect(apiLocation).toContain('limit_conn gc_conn 8;');
    expect(apiLocation).toContain('limit_req_status 429;');
    expect(directives(https!)).toContain('client_max_body_size 16k;');
    expect(directives(https!)).toContain('limit_req zone=gc_site burst=40 nodelay;');
  });

  it('waits for the AI longer than the browser does (60 s), and no longer than a request can run', () => {
    const timeout = Number(/proxy_read_timeout (\d+)s;/.exec(apiLocation)?.[1]);
    expect(timeout).toBeGreaterThan(60);
    expect(timeout).toBeLessThanOrEqual(120);
    expect(conf).not.toMatch(/NDJSON|agent|sandbox|advanced/i);
  });

  it('denies dotfiles and uses modern TLS only', () => {
    expect(https).toMatch(/location ~ \/\\\. \{\s*deny all;/);
    expect(https).toContain('ssl_protocols TLSv1.2 TLSv1.3;');
  });
});

describe('environment template', () => {
  const sample = read('apps/api/.env.example');
  it('documents every variable the backend reads, with no secret values', () => {
    for (const name of ['HOST', 'PORT', 'CLIENT_ORIGINS', 'GEMINI_API_KEY', 'GROQ_API_KEY', 'GEMINI_ALLOWED_MODELS', 'GROQ_ALLOWED_MODELS',
      'AI_REQUESTS_PER_MINUTE', 'AI_REQUESTS_PER_DAY', 'AI_MAX_CONCURRENT', 'AI_TIMEOUT_MS', 'TRUST_PROXY']) {
      expect(sample, name).toMatch(new RegExp(`^#?\\s*${name}=`, 'm'));
    }
    expect(sample).not.toMatch(/AIza[0-9A-Za-z_-]{20,}|gsk_[0-9A-Za-z]{20,}/);
    expect(sample).toMatch(/^GEMINI_API_KEY=$/m);
    expect(sample).toMatch(/^GROQ_API_KEY=$/m);
  });

  it('says nothing of the removed code agent, its queue or its sandbox', () => {
    expect(sample).not.toMatch(/ADVANCED|SANDBOX|GAME_JOB|agent|Docker/i);
  });
});

describe('PM2 ecosystem (deploy/pm2/ecosystem.config.cjs)', () => {
  const require = createRequire(import.meta.url);
  const config = require('../../../deploy/pm2/ecosystem.config.cjs') as {
    apps: Array<{ name: string; cwd: string; script: string; instances: number; exec_mode: string; env: Record<string, string> }>;
  };
  const app = config.apps[0]!;

  it('runs exactly one forked instance (limits and the AI queue live in memory)', () => {
    expect(config.apps).toHaveLength(1);
    expect(app.instances).toBe(1);
    expect(app.exec_mode).toBe('fork');
  });

  it('keeps the production safety settings and the port Nginx proxies to', () => {
    expect(app.env).toMatchObject({ NODE_ENV: 'production', HOST: '127.0.0.1', PORT: '3001', TRUST_PROXY: 'loopback' });
    expect(read('deploy/nginx/gamecreator.conf')).toContain(`proxy_pass http://127.0.0.1:${app.env.PORT};`);
  });

  it('starts the built server from the current release, with no secrets in the file', () => {
    expect(app.script).toBe('dist/server.js');
    expect(app.cwd).toMatch(/\/current\/apps\/api$/);
    expect(read('deploy/pm2/ecosystem.config.cjs')).not.toMatch(/API_KEY|AIza|gsk_/);
  });

  it('uses the app name the scripts expect', () => {
    expect(read('deploy/bin/lib.sh')).toContain(`GC_APP_NAME="\${GC_APP_NAME:-${app.name}}"`);
  });
});

describe('CI/CD files', () => {
  const deployWorkflow = read('.github/workflows/deploy.yml');
  const scripts = ['bootstrap', 'deploy', 'rollback', 'backup', 'restore'];

  it('deploys from main only, one at a time, and never cancels a running deploy', () => {
    expect(deployWorkflow).toMatch(/push:\s*\n\s*branches: \[main\]/);
    expect(deployWorkflow).toMatch(/group: deploy-production\s*\n\s*cancel-in-progress: false/);
  });

  it('gates the deploy on verification and takes AWS keys only from environment secrets', () => {
    expect(deployWorkflow).toMatch(/deploy:\s*\n\s*name: [^\n]+\n\s*needs: verify/);
    for (const file of ['deploy.yml', 'rollback.yml']) {
      const text = read(`.github/workflows/${file}`);
      expect(text, file).toContain('aws-access-key-id: ${{ secrets.AWS_ACCESS_KEY_ID }}');
      expect(text, file).toContain('aws-secret-access-key: ${{ secrets.AWS_SECRET_ACCESS_KEY }}');
      expect(text, file).toContain('environment: production');
      // No literal key anywhere: an access key id is AKIA/ASIA + 16 characters.
      expect(text, file).not.toMatch(/\b(AKIA|ASIA)[A-Z0-9]{16}\b/);
    }
  });

  it('keeps the pull-request workflow away from AWS', () => {
    const ci = read('.github/workflows/ci.yml');
    expect(ci).not.toMatch(/aws-actions|aws-region|role-to-assume|id-token|aws ssm|aws s3/);
    expect(ci).toContain('pull_request');
  });

  it('packages every file that deploy.sh insists on', () => {
    const required = [...read('deploy/bin/deploy.sh').matchAll(/for f in ([^;]+?);\s*do/gs)]
      .flatMap((match) => (match[1] ?? '').replace(/\\\s*\n/g, ' ').split(/\s+/).filter(Boolean));
    expect(required.length).toBeGreaterThan(5);
    const copied = ['apps/api/dist', 'apps/api/package.json', 'apps/web/dist', 'apps/web/package.json',
      'packages/contracts/dist', 'packages/contracts/package.json', 'package-lock.json', 'deploy'];
    for (const name of copied) expect(deployWorkflow, name).toContain(name);
    // web/ in the release is a copy of apps/web/dist; everything else keeps its repository path.
    expect(deployWorkflow).toContain('cp -r apps/web/dist stage/web');
    for (const file of required) {
      expect(/^(web|apps\/api\/dist|packages\/contracts\/dist|deploy)\/|^package-lock\.json$/.test(file), file).toBe(true);
    }
  });

  it('has strict, LF-only shell scripts and forces LF in git', () => {
    expect(read('.gitattributes')).toMatch(/^\*\.sh\s+text\s+eol=lf/m);
    for (const name of [...scripts, 'lib']) {
      const text = read(`deploy/bin/${name}.sh`);
      expect(text.startsWith('#!/usr/bin/env bash\n'), name).toBe(true);
      expect(text, name).not.toContain('\r');
      if (name !== 'lib') expect(text, name).toMatch(/^set -euo pipefail$/m);
    }
  });

  it('never prints or commits secret files', () => {
    for (const name of scripts) expect(read(`deploy/bin/${name}.sh`), name).not.toMatch(/cat [^\n]*api\.env|echo [^\n]*API_KEY/);
    expect(read('.gitignore')).toMatch(/^\.env$/m);
  });
});
