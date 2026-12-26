import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Radio,
  ClipboardList,
  Target,
  MessageSquare,
  Bot,
  LogIn,
  LogOut,
  Shield,
  RefreshCw,
} from 'lucide-react';
import { api, buildWsUrl } from './api.js';
import ScoreboardHeader from './components/ScoreboardHeader.jsx';
import LiveFeedPanel from './components/LiveFeedPanel.jsx';
import ScorecardPanel from './components/ScorecardPanel.jsx';
import PredictionsPanel from './components/PredictionsPanel.jsx';
import FanChatPanel from './components/FanChatPanel.jsx';
import AskMatchPanel from './components/AskMatchPanel.jsx';
import AuthModal from './components/AuthModal.jsx';

const MATCH_ID = 'demo';
const AUTH_STORAGE_KEY = 'krikbuzz_auth_v1';

export default function App() {
  const [auth, setAuth] = useState(() => {
    try {
      const raw = localStorage.getItem(AUTH_STORAGE_KEY);
      return raw ? JSON.parse(raw) : { token: '', user: null };
    } catch {
      return { token: '', user: null };
    }
  });
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const [match, setMatch] = useState(null);
  const [balls, setBalls] = useState([]);
  const [leaderboard, setLeaderboard] = useState([]);
  const [myPredictions, setMyPredictions] = useState([]);
  const [chatMessages, setChatMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState('');

  const [wsStatus, setWsStatus] = useState('connecting'); // connecting | open | closed
  const [mobileTab, setMobileTab] = useState('feed');
  const [desktopLeftTab, setDesktopLeftTab] = useState('feed');
  const [desktopRightTab, setDesktopRightTab] = useState('predict');
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 960 : true
  );
  const [simBusy, setSimBusy] = useState(false);

  const lastSeqRef = useRef(0);
  const cycleRef = useRef(1);
  const tokenRef = useRef(auth.token);
  tokenRef.current = auth.token;

  useEffect(() => {
    const onResize = () => setIsDesktop(window.innerWidth >= 960);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const persistAuth = useCallback((nextAuth) => {
    setAuth(nextAuth);
    try {
      if (nextAuth.token) {
        localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(nextAuth));
      } else {
        localStorage.removeItem(AUTH_STORAGE_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  const refreshLeaderboardAndPicks = useCallback(async () => {
    try {
      const lbRes = await api.getLeaderboard(MATCH_ID);
      setLeaderboard(lbRes.leaderboard || []);
      if (tokenRef.current) {
        const myRes = await api.getMyPredictions(MATCH_ID, tokenRef.current);
        setMyPredictions(myRes.predictions || []);
      }
    } catch {
      // Keep previous leaderboard state on transient error
    }
  }, []);

  const loadInitialData = useCallback(async () => {
    setLoading(true);
    setPageError('');
    try {
      const [matchRes, ballsRes, lbRes, chatRes] = await Promise.all([
        api.getMatch(MATCH_ID),
        api.getBalls(MATCH_ID, 0, 'current'),
        api.getLeaderboard(MATCH_ID),
        api.getChat(MATCH_ID),
      ]);

      const loadedMatch = matchRes.match;
      const loadedBalls = ballsRes.balls || [];
      setMatch(loadedMatch);
      setBalls(loadedBalls);
      setLeaderboard(lbRes.leaderboard || []);
      setChatMessages(chatRes.messages || []);

      cycleRef.current = loadedMatch.cycle || 1;
      const maxBallSeq = loadedBalls.length ? loadedBalls[loadedBalls.length - 1].seq : 0;
      lastSeqRef.current = Math.max(loadedMatch.lastSeq || 0, maxBallSeq);

      if (tokenRef.current) {
        try {
          const [meRes, myPredRes] = await Promise.all([
            api.me(tokenRef.current),
            api.getMyPredictions(MATCH_ID, tokenRef.current),
          ]);
          persistAuth({ token: tokenRef.current, user: meRes.user });
          setMyPredictions(myPredRes.predictions || []);
        } catch (err) {
          if (err.status === 401) {
            persistAuth({ token: '', user: null });
            setMyPredictions([]);
          }
        }
      }
    } catch (err) {
      setPageError(err.message || 'Unable to connect to Krikbuzz Live server.');
    } finally {
      setLoading(false);
    }
  }, [persistAuth]);

  useEffect(() => {
    loadInitialData();
  }, [loadInitialData]);

  // Resilient WebSocket connection with ordered catch-up using ?since=<lastSeq>
  useEffect(() => {
    if (loading) return;
    let ws = null;
    let retryTimer = null;
    let attempt = 0;
    let unmounted = false;

    function connect() {
      if (unmounted) return;
      setWsStatus('connecting');
      const url = buildWsUrl(MATCH_ID, lastSeqRef.current);
      ws = new WebSocket(url);

      ws.onopen = () => {
        attempt = 0;
        setWsStatus('open');
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'ball' && msg.ball) {
            const incoming = msg.ball;
            if (incoming.seq > lastSeqRef.current) {
              lastSeqRef.current = incoming.seq;
            }

            if (incoming.cycle && incoming.cycle !== cycleRef.current) {
              cycleRef.current = incoming.cycle;
              setBalls([incoming]);
              setMyPredictions([]);
            } else {
              setBalls((prev) => {
                if (prev.some((b) => b.seq === incoming.seq)) return prev;
                return [...prev, incoming].sort((a, b) => a.seq - b.seq);
              });
            }
            if (msg.match) {
              setMatch(msg.match);
            }
          } else if (msg.type === 'commentary') {
            setBalls((prev) =>
              prev.map((b) =>
                b.seq === msg.seq
                  ? { ...b, commentary: msg.commentary, commentarySource: msg.source }
                  : b
              )
            );
          } else if (msg.type === 'over_completed') {
            refreshLeaderboardAndPicks();
          } else if (msg.type === 'innings_summary' && msg.summary) {
            setMatch((prev) => {
              if (!prev) return prev;
              const nextData = prev.inningsData.map((inn) =>
                inn.inningsNumber === msg.innings ? { ...inn, summary: msg.summary } : inn
              );
              return { ...prev, inningsData: nextData };
            });
          } else if (msg.type === 'match_state' && msg.match) {
            if (msg.match.cycle !== cycleRef.current) {
              cycleRef.current = msg.match.cycle;
              setBalls([]);
              setMyPredictions([]);
            }
            setMatch(msg.match);
          } else if (msg.type === 'chat' && msg.message) {
            setChatMessages((prev) => {
              const id = msg.message.id || msg.message._id;
              if (prev.some((m) => (m.id || m._id) === id)) return prev;
              return [...prev.slice(-79), msg.message];
            });
          }
        } catch {
          // Ignore invalid WS JSON
        }
      };

      ws.onclose = () => {
        if (unmounted) return;
        setWsStatus('closed');
        const delay = Math.min(3000, 700 * Math.pow(1.5, attempt));
        attempt += 1;
        retryTimer = setTimeout(connect, delay);
      };

      ws.onerror = () => {
        ws?.close();
      };
    }

    connect();

    return () => {
      unmounted = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (ws) ws.close();
    };
  }, [loading, refreshLeaderboardAndPicks]);

  async function handleLogin(creds) {
    const res = await api.login(creds);
    persistAuth({ token: res.token, user: res.user });
    const myRes = await api.getMyPredictions(MATCH_ID, res.token);
    setMyPredictions(myRes.predictions || []);
  }

  async function handleSignup(payload) {
    const res = await api.signup(payload);
    persistAuth({ token: res.token, user: res.user });
    setMyPredictions([]);
  }

  function handleLogout() {
    persistAuth({ token: '', user: null });
    setMyPredictions([]);
  }

  async function handleSubmitPrediction(payload) {
    const res = await api.placePrediction(MATCH_ID, payload, auth.token);
    setMyPredictions((prev) => [...prev, res.prediction]);
    refreshLeaderboardAndPicks();
  }

  async function handleSendChat(text) {
    const res = await api.sendChat(MATCH_ID, text, auth.token);
    setChatMessages((prev) => {
      const id = res.message.id || res.message._id;
      if (prev.some((m) => (m.id || m._id) === id)) return prev;
      return [...prev.slice(-79), res.message];
    });
  }

  async function handleAsk(question) {
    return api.askMatch(MATCH_ID, question, auth.token);
  }

  async function handleSimulate(payload) {
    setSimBusy(true);
    try {
      await api.simulate(MATCH_ID, payload, auth.token);
    } finally {
      setSimBusy(false);
    }
  }

  const connLabel =
    wsStatus === 'open' ? 'Live Sync' : wsStatus === 'connecting' ? 'Syncing...' : 'Reconnecting';

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">
            KB
          </div>
          <div>
            <h1 className="brand-title">Krikbuzz Live</h1>
            <div className="brand-sub">Real-time Match Centre</div>
          </div>
        </div>

        <div className="topbar-actions">
          <span className="conn-pill" role="status" aria-live="polite">
            <span className={`conn-dot ${wsStatus}`} />
            {connLabel}
          </span>

          {auth.user ? (
            <>
              <span style={{ fontSize: '0.82rem', fontWeight: 600 }}>
                {auth.user.name}
                {auth.user.role === 'admin' && <span className="role-chip">Admin</span>}
              </span>
              <button type="button" className="btn btn-sm" onClick={handleLogout}>
                <LogOut size={14} />
                Log Out
              </button>
            </>
          ) : (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setAuthModalOpen(true)}>
              <LogIn size={14} />
              Sign In
            </button>
          )}
        </div>
      </header>

      {pageError && (
        <div className="alert alert-error" role="alert">
          <span>{pageError}</span>
          <button type="button" className="btn btn-sm" onClick={loadInitialData}>
            <RefreshCw size={14} />
            Retry
          </button>
        </div>
      )}

      <main>
        <ScoreboardHeader match={match} />

        {auth.user?.role === 'admin' && (
          <section className="admin-bar" aria-label="Admin ball simulator controls">
            <span className="admin-title">
              <Shield size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
              Admin Simulator Controls
            </span>
            <div className="admin-controls">
              <button
                type="button"
                className="btn btn-sm"
                disabled={simBusy}
                onClick={() => handleSimulate({})}
              >
                +1 Ball
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={simBusy}
                onClick={() => handleSimulate({ outcome: { runsOffBat: 4 } })}
              >
                +4 Four
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={simBusy}
                onClick={() => handleSimulate({ outcome: { runsOffBat: 6 } })}
              >
                +6 Six
              </button>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                disabled={simBusy}
                onClick={() => handleSimulate({ outcome: { isWicket: true, wicketType: 'caught' } })}
              >
                +Wicket
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={simBusy}
                onClick={() => handleSimulate({ action: 'over' })}
              >
                Finish Over
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={simBusy}
                onClick={() => handleSimulate({ action: 'reset' })}
              >
                New Cycle
              </button>
            </div>
          </section>
        )}

        {isDesktop ? (
          <div className="desktop-workspace">
            <div className="desktop-col">
              <div className="sub-tab-pills" role="tablist" aria-label="Match view">
                <button
                  type="button"
                  role="tab"
                  aria-selected={desktopLeftTab === 'feed'}
                  className={`pill-btn ${desktopLeftTab === 'feed' ? 'active' : ''}`}
                  onClick={() => setDesktopLeftTab('feed')}
                >
                  Live Ball-by-Ball
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={desktopLeftTab === 'scorecard'}
                  className={`pill-btn ${desktopLeftTab === 'scorecard' ? 'active' : ''}`}
                  onClick={() => setDesktopLeftTab('scorecard')}
                >
                  Full Scorecard
                </button>
              </div>

              {desktopLeftTab === 'feed' ? (
                <LiveFeedPanel match={match} balls={balls} loading={loading} />
              ) : (
                <ScorecardPanel match={match} />
              )}
            </div>

            <div className="desktop-col">
              <div className="sub-tab-pills" role="tablist" aria-label="Fan engagement">
                <button
                  type="button"
                  role="tab"
                  aria-selected={desktopRightTab === 'predict'}
                  className={`pill-btn ${desktopRightTab === 'predict' ? 'active' : ''}`}
                  onClick={() => setDesktopRightTab('predict')}
                >
                  Predict &amp; Leaderboard
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={desktopRightTab === 'chat'}
                  className={`pill-btn ${desktopRightTab === 'chat' ? 'active' : ''}`}
                  onClick={() => setDesktopRightTab('chat')}
                >
                  Fan Chat ({chatMessages.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={desktopRightTab === 'ask'}
                  className={`pill-btn ${desktopRightTab === 'ask' ? 'active' : ''}`}
                  onClick={() => setDesktopRightTab('ask')}
                >
                  Ask Match
                </button>
              </div>

              {desktopRightTab === 'predict' && (
                <PredictionsPanel
                  match={match}
                  user={auth.user}
                  myPredictions={myPredictions}
                  leaderboard={leaderboard}
                  onSubmitPrediction={handleSubmitPrediction}
                  onRequireAuth={() => setAuthModalOpen(true)}
                />
              )}
              {desktopRightTab === 'chat' && (
                <FanChatPanel
                  user={auth.user}
                  messages={chatMessages}
                  onSendMessage={handleSendChat}
                  onRequireAuth={() => setAuthModalOpen(true)}
                />
              )}
              {desktopRightTab === 'ask' && <AskMatchPanel onAsk={handleAsk} />}
            </div>
          </div>
        ) : (
          <div>
            {mobileTab === 'feed' && <LiveFeedPanel match={match} balls={balls} loading={loading} />}
            {mobileTab === 'scorecard' && <ScorecardPanel match={match} />}
            {mobileTab === 'predict' && (
              <PredictionsPanel
                match={match}
                user={auth.user}
                myPredictions={myPredictions}
                leaderboard={leaderboard}
                onSubmitPrediction={handleSubmitPrediction}
                onRequireAuth={() => setAuthModalOpen(true)}
              />
            )}
            {mobileTab === 'chat' && (
              <FanChatPanel
                user={auth.user}
                messages={chatMessages}
                onSendMessage={handleSendChat}
                onRequireAuth={() => setAuthModalOpen(true)}
              />
            )}
            {mobileTab === 'ask' && <AskMatchPanel onAsk={handleAsk} />}
          </div>
        )}
      </main>

      {!isDesktop && (
        <nav className="mobile-tabs" role="tablist" aria-label="Match sections">
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === 'feed'}
            className={`tab-btn ${mobileTab === 'feed' ? 'active' : ''}`}
            onClick={() => setMobileTab('feed')}
          >
            <Radio size={17} />
            Feed
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === 'scorecard'}
            className={`tab-btn ${mobileTab === 'scorecard' ? 'active' : ''}`}
            onClick={() => setMobileTab('scorecard')}
          >
            <ClipboardList size={17} />
            Scorecard
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === 'predict'}
            className={`tab-btn ${mobileTab === 'predict' ? 'active' : ''}`}
            onClick={() => setMobileTab('predict')}
          >
            <Target size={17} />
            Predict
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === 'chat'}
            className={`tab-btn ${mobileTab === 'chat' ? 'active' : ''}`}
            onClick={() => setMobileTab('chat')}
          >
            <MessageSquare size={17} />
            Chat
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === 'ask'}
            className={`tab-btn ${mobileTab === 'ask' ? 'active' : ''}`}
            onClick={() => setMobileTab('ask')}
          >
            <Bot size={17} />
            Ask AI
          </button>
        </nav>
      )}

      <AuthModal
        isOpen={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onLogin={handleLogin}
        onSignup={handleSignup}
      />
    </div>
  );
}
