import { useEffect, useState } from 'react';
import { api, getToken, setToken, type HealthInfo } from './api';
import { DataPage } from './pages/DataPage';
import { HomePage } from './pages/HomePage';
import { RunPage } from './pages/RunPage';
import { Link, usePath } from './router';

function TokenPrompt() {
  const [value, setValue] = useState(getToken());
  return (
    <div className="token-prompt">
      <span>This deployment requires an access token.</span>
      <input className="input" type="password" value={value} onChange={(e) => setValue(e.target.value)} placeholder="Access token" />
      <button
        className="btn btn-primary"
        onClick={() => {
          setToken(value.trim());
          window.location.reload();
        }}
      >
        Save
      </button>
    </div>
  );
}

export function App() {
  const path = usePath();
  const [health, setHealth] = useState<HealthInfo | null>(null);

  useEffect(() => {
    api.health().then(setHealth).catch(() => setHealth(null));
  }, []);

  const runMatch = path.match(/^\/runs\/([\w-]+)\/?$/);
  let page;
  if (runMatch) page = <RunPage id={runMatch[1]!} />;
  else if (path.startsWith('/data')) page = <DataPage />;
  else page = <HomePage />;

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <Link to="/" className="brand">
            <span className="logo">⚙</span> Agent Harness <span className="muted">· Ops Assistant</span>
          </Link>
          <nav>
            <Link to="/" className={!path.startsWith('/data') ? 'active' : ''}>
              Runs
            </Link>
            <Link to="/data" className={path.startsWith('/data') ? 'active' : ''}>
              Tools & mock data
            </Link>
          </nav>
          <div className="health">
            {health && (
              <span className={`dot ${health.llmConfigured ? 'ok' : 'bad'}`} title={health.llmConfigured ? 'LLM configured' : 'LLM_API_KEY missing'} />
            )}
            {health?.model}
          </div>
        </div>
      </header>
      {health?.authEnabled && !getToken() && <TokenPrompt />}
      <main className="container">{page}</main>
      <footer className="footer muted small">
        Agent Harness · Cloudflare Workers + D1 + Durable Objects ·{' '}
        <a href="https://github.com/arnozeng98/agent-harness" target="_blank" rel="noreferrer">
          GitHub
        </a>
      </footer>
    </>
  );
}
