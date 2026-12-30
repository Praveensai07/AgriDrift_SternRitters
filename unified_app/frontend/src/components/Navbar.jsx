import React, { useState } from 'react';
import { NavLink, Link, useLocation } from 'react-router-dom';
import { useRun } from '../context/RunContext.jsx';

export default function Navbar() {
  const [menuOpen, setMenuOpen] = useState(false);
  const { runId } = useRun();
  const location = useLocation();

  const runQuery = runId ? `?run_id=${runId}` : '';

  const navItems = [
    { to: '/', label: 'Dashboard', num: null, end: true },
    { to: `/weed-detection`, label: 'Weed Detection', num: '01', end: false },
    { to: `/spray-planner${runQuery}`, matchPath: '/spray-planner', label: 'Spray Planner', num: '02', end: false },
    { to: `/simulator${runQuery}`, matchPath: '/simulator', label: '3D Simulator', num: '03', end: false },
  ];

  return (
    <header className="uni-header">
      <Link className="uni-brand" to="/" aria-label="AgriDrift AI home" onClick={() => setMenuOpen(false)}>
        <img src="/assets/drone.png" alt="" className="uni-brand-mark" />
        <span className="uni-brand-name">
          AGRIDRIFT AI
          <span>STERNRITTERS · AGRI SYSTEMS</span>
        </span>
      </Link>

      <nav className={`uni-nav ${menuOpen ? 'open' : ''}`} aria-label="Main navigation">
        {navItems.map((item) => {
          const isMatch = item.end
            ? location.pathname === '/'
            : location.pathname === (item.matchPath || item.to);
          return (
            <NavLink
              key={item.label}
              to={item.to}
              end={item.end}
              className={`uni-nav-link ${isMatch ? 'active' : ''}`}
              onClick={() => setMenuOpen(false)}
            >
              {item.label}
              {item.num && <span className="uni-nav-num">{item.num}</span>}
            </NavLink>
          );
        })}
      </nav>

      <div className="uni-header-right">
        {runId ? (
          <Link
            to={`/spray-planner?run_id=${runId}`}
            className="uni-run-chip"
            title={`Active run: ${runId}`}
          >
            <span className="uni-status-dot" />
            Run {runId.slice(0, 8)}
          </Link>
        ) : (
          <Link className="uni-header-cta" to="/weed-detection">
            Start Pipeline <span aria-hidden="true">↗</span>
          </Link>
        )}
        <button
          type="button"
          className="uni-menu-toggle"
          aria-label={menuOpen ? 'Close navigation' : 'Open navigation'}
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((o) => !o)}
        >
          {menuOpen ? '×' : '☰'}
        </button>
      </div>
    </header>
  );
}
