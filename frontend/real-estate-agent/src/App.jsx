import { useState, useRef, useEffect, useMemo } from "react";
import { streamMessage, resetSession } from "./api.js";
import { parseAgentResponse, mergeListingData } from "./lib/parse.js";
import {
  loadSessions, saveSessions, loadCurrentId, saveCurrentId,
  newSession, deriveTitle,
} from "./lib/storage.js";
import { Icons } from "./components/Icons.jsx";
import { MapPanel } from "./components/MapPanel.jsx";
import { MortgageModal } from "./components/MortgageModal.jsx";
import { AssistantTurn } from "./components/AssistantTurn.jsx";
import { StripCard } from "./components/StripCard.jsx";
import { ChatHistory } from "./components/ChatHistory.jsx";
import { ContactWidget } from "./components/ContactWidget.jsx";
import "./styles.css";

const SUGGESTIONS = [
  { icon: <Icons.Home/>,     title: "Family home in Austin",   text: "3-bed under $900k with good schools and a short downtown commute" },
  { icon: <Icons.Building/>, title: "Tampa waterfront condo",  text: "2-bed condo near downtown Tampa under $600k, walkable" },
  { icon: <Icons.Trend/>,    title: "Investment in Charlotte", text: "Townhouses under $400k with strong rental yield" },
  { icon: <Icons.Map/>,      title: "Nashville detached",      text: "3-bed detached in East Nashville under $700k" },
];

// One honest label. This shows only between sending and the first streamed
// event, when the agent has genuinely not decided what to call yet; once it
// has, real tool rows replace it. Nothing here is on a timer pretending to
// be progress.
function ThinkingBubble() {
  return (
    <div className="thinking">
      <div className="think-dots"><span/><span/><span/></div>
      <span>Thinking</span>
    </div>
  );
}

const prefersReducedMotion = () =>
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

// Chip on a failed turn. It resends the question above it; the words themselves
// would mean nothing to the model, since a failed turn isn't kept in its history.
const TRY_AGAIN = "Try again";

const NONE = []; // one shared empty list, so effects don't see a new one each render

// ─── Sessions bootstrap ──────────────────────────────────────────────────────
function storedActive(session) {
  return session?.properties?.find(p => p.id === session.activePropertyId) || null;
}
function bootstrapSessions() {
  const stored = loadSessions();
  if (stored.length > 0) return stored;
  return [newSession()];
}
function bootstrapCurrentId(sessions) {
  const stored = loadCurrentId();
  if (stored && sessions.some(s => s.id === stored)) return stored;
  return sessions[0]?.id ?? null;
}


// Listings from finished search_listings calls, shaped like the cards expect.
// The search returns the street alone, so add the city and state here.
function listingsFromTools(toolEvents) {
  return toolEvents
    .filter(e => e.name === 'search_listings' && e.result && Array.isArray(e.result.listings))
    .flatMap(e => e.result.listings)
    .filter(l => l && l.price)
    .map(l => ({
      ...l,
      address: [l.address, l.city, l.state].filter(Boolean).join(', '),
      neighborhood: l.neighborhood || l.city,
    }));
}

export default function HomeAgent() {
  const [sessions, setSessions] = useState(bootstrapSessions);
  const [currentSessionId, setCurrentSessionId] = useState(() => bootstrapCurrentId(sessions));

  // The open chat is read straight from its session record. Only the focused
  // listing is separate state, because it can come from an earlier answer and
  // so not be in `properties`.
  const currentSession  = sessions.find(s => s.id === currentSessionId);
  const messages        = currentSession?.messages || NONE;
  const properties      = currentSession?.properties || NONE;
  const serverSessionId = currentSession?.serverSessionId || null;
  const [activeProperty, setActiveListing]      = useState(() => storedActive(currentSession));

  const [input, setInput]                       = useState('');
  const [loading, setLoading]                   = useState(false);
  const [mortgageModal, setMortgageModal]       = useState(null);
  const [historyDrawerOpen, setHistoryDrawerOpen] = useState(false);
  const [mobileView, setMobileView]             = useState('chat'); // 'chat' | 'map'

  const pickedIdRef    = useRef(null); // listing the user clicked during the current turn
  const messagesEndRef = useRef(null);
  const textareaRef    = useRef(null);
  const genRef         = useRef(0);

  // ─── Current-session setters ──────────────────────────────────────────────
  const updateCurrent = (change) => setSessions(prev =>
    prev.map(s => s.id === currentSessionId ? { ...s, ...change(s) } : s));

  const setMessages = (update) => updateCurrent(s => {
    const messages = update(s.messages || []);
    return {
      messages,
      title: s.title === "New chat" ? deriveTitle(messages) : s.title,
      updatedAt: Date.now(),
    };
  });
  const setProperties      = (properties) => updateCurrent(() => ({ properties }));
  const setServerSessionId = (id) => updateCurrent(() => ({ serverSessionId: id }));
  const setActiveProperty  = (prop) => {
    setActiveListing(prop);
    updateCurrent(() => ({ activePropertyId: prop?.id ?? null }));
  };

  const openSession = (s) => {
    setCurrentSessionId(s.id);
    setActiveListing(storedActive(s));
  };

  // Persist sessions + current id to localStorage whenever they change
  useEffect(() => { saveSessions(sessions); }, [sessions]);
  useEffect(() => { saveCurrentId(currentSessionId); }, [currentSessionId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    });
  }, [messages, loading]);

  // ─── Session ops ──────────────────────────────────────────────────────────
  const handleNewChat = () => {
    genRef.current += 1;
    setLoading(false);
    const s = newSession();
    setSessions(prev => [s, ...prev]);
    openSession(s);
    setInput('');
    setMortgageModal(null);
  };

  const handleSelectChat = (id) => {
    setHistoryDrawerOpen(false);
    const target = sessions.find(s => s.id === id);
    if (!target || id === currentSessionId) return;
    genRef.current += 1;
    setLoading(false);
    openSession(target);
    setMortgageModal(null);
  };

  const handleDeleteChat = async (id) => {
    const target = sessions.find(s => s.id === id);
    if (target?.serverSessionId) resetSession(target.serverSessionId);

    const remaining = sessions.filter(s => s.id !== id);
    if (id === currentSessionId) {
      if (remaining.length === 0) {
        const fresh = newSession();
        setSessions([fresh]);
        openSession(fresh);
      } else {
        setSessions(remaining);
        openSession(remaining[0]);
      }
    } else {
      setSessions(remaining);
    }
  };

  const focusProperty = (prop) => setActiveProperty(prop);

  // ─── Send ─────────────────────────────────────────────────────────────────
  const sendMessage = async (text) => {
    const content = (text || input).trim();
    if (!content || loading) return;
    setInput('');
    if (textareaRef.current) textareaRef.current.style.height = 'auto';

    const myGen = ++genRef.current;
    pickedIdRef.current = null;
    setMessages(prev => [...prev, { role: 'user', content }]);
    setLoading(true);

    let streamingText = "";
    let messageStarted = false;
    const toolEvents = [];

    const isAlive = () => myGen === genRef.current;
    const ensureMessage = () => {
      if (messageStarted || !isAlive()) return;
      messageStarted = true;
      setLoading(false);
      setMessages(prev => [...prev, {
        role: 'assistant', content: "", streaming: true, toolListings: [], toolEvents: [...toolEvents],
      }]);
    };
    const patchLast = (patch) => {
      if (!isAlive()) return;
      setMessages(prev => {
        const last = prev[prev.length - 1];
        if (!last || last.role !== 'assistant') return prev;
        return [...prev.slice(0, -1), { ...last, ...patch }];
      });
    };

    // New results select the first listing, unless the user already picked one
    // during this turn and it is still in the list.
    const selectFrom = (listings) => {
      const picked = listings.find(l => String(l.id) === String(pickedIdRef.current));
      setActiveProperty(picked || listings[0]);
    };

    try {
      await streamMessage(content, (event) => {
        if (!isAlive()) return;
        if (event.type === "tool_start") {
          toolEvents.push({ name: event.name, args: event.args, status: 'running', result: null });
          ensureMessage();
          patchLast({ toolEvents: [...toolEvents] });
        } else if (event.type === "tool_end") {
          for (let i = toolEvents.length - 1; i >= 0; i--) {
            if (toolEvents[i].name === event.name && toolEvents[i].status === 'running') {
              toolEvents[i] = { ...toolEvents[i], status: 'done', result: event.result };
              break;
            }
          }
          ensureMessage();
          // Show the listing cards as soon as the search returns. The model's
          // written summary and its scores fill in when they arrive, which
          // can take a while; until then the raw listings beat an empty screen.
          const early = listingsFromTools(toolEvents);
          patchLast({ toolEvents: [...toolEvents], toolListings: early });
          if (event.name === 'search_listings' && early.length > 0) {
            setProperties(early);
            selectFrom(early);
          }
        } else if (event.type === "text") {
          streamingText += event.chunk;
          ensureMessage();
          patchLast({ content: streamingText });
        } else if (event.type === "done") {
          setLoading(false);
          if (event.session_id && isAlive()) setServerSessionId(event.session_id);

          const toolListings = listingsFromTools(toolEvents);

          if (!messageStarted) {
            if (isAlive()) {
              setMessages(prev => [...prev, {
                role: 'assistant', content: "", streaming: false, toolListings, toolEvents: [...toolEvents],
              }]);
            }
          } else {
            patchLast({ streaming: false, toolListings, toolEvents: [...toolEvents] });
          }

          const { listings: parsedListings } = parseAgentResponse(streamingText);
          const finalListings = mergeListingData(parsedListings, toolListings);
          if (finalListings.length > 0 && isAlive()) {
            setProperties(finalListings);
            selectFrom(finalListings);
          }
        } else if (event.type === "error") {
          // The server sends a short, safe sentence (never the raw error).
          const err = new Error(event.message || "Something went wrong. Please try again.");
          err.userFacing = true;
          err.code = event.code;
          throw err;
        }
      }, { sessionId: serverSessionId });
    } catch (err) {
      setLoading(false);
      if (!isAlive()) return;
      // Rate-limit / budget / size errors carry their own copy from the server.
      // Only a local dev build should talk about port 8000. In production the
      // page and the API share one origin, so a network failure here means
      // the server restarted or dropped the connection.
      const unreachable = import.meta.env.DEV
        ? "I couldn't reach the local agent. Make sure the API is running on port 8000."
        : "I couldn't reach HomeAgent's server. It may be restarting, so please try again in a minute.";
      const fail = err?.userFacing
        ? `${err.message}\n<<<FOLLOWUPS:["${TRY_AGAIN}","What can HomeAgent do?"]>>>`
        : `${unreachable}\n<<<FOLLOWUPS:["${TRY_AGAIN}","What can HomeAgent do?"]>>>`;
      setMessages(prev => {
        const last = prev[prev.length - 1];
        if (last && last.role === 'assistant' && last.streaming) {
          return [...prev.slice(0, -1), { ...last, content: fail, streaming: false }];
        }
        return [...prev, { role: 'assistant', content: fail }];
      });
    }
  };

  const pickProperty = (prop) => {
    pickedIdRef.current = prop.id;
    focusProperty(prop);
  };

  const handleKey = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); }
  };

  const sortedSessions = useMemo(
    () => [...sessions].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)),
    [sessions]
  );

  const hasMessages = messages.length > 0;

  return (
    <div className="app">

      <header className="top-bar">
        <button
          className="menu-btn"
          onClick={() => setHistoryDrawerOpen(true)}
          title="Show chats"
        >
          <Icons.Menu/>
        </button>

        <a className="brand" href="/">
          <span className="brand-mark"><Icons.Logo/></span>
          <span className="brand-name">HomeAgent</span>
        </a>

        {properties.length > 0 && (
          <div className="top-meta count-chip hide-mobile">
            {properties.length} listing{properties.length === 1 ? '' : 's'}
          </div>
        )}

        {/* Mobile-only view switcher */}
        <div className="view-tabs">
          <button
            className={`view-tab ${mobileView === 'chat' ? 'active' : ''}`}
            onClick={() => setMobileView('chat')}
          >Chat</button>
          <button
            className={`view-tab ${mobileView === 'map' ? 'active' : ''}`}
            onClick={() => setMobileView('map')}
          >
            Map{properties.length > 0 && <span className="view-tab-badge">{properties.length}</span>}
          </button>
        </div>

        <div className="top-actions">
          <button className="new-chat-btn" onClick={handleNewChat}>
            <Icons.Plus/><span className="hide-mobile">New chat</span>
          </button>
          {activeProperty && (
            <button className="ghost hide-mobile" onClick={() => setMortgageModal(activeProperty)}>
              Mortgage
            </button>
          )}
        </div>
      </header>

      <div className={`below view-${mobileView} ${historyDrawerOpen ? 'drawer-open' : ''}`}>

        {/* Backdrop for drawer (mobile/tablet only) */}
        {historyDrawerOpen && (
          <div className="drawer-backdrop" onClick={() => setHistoryDrawerOpen(false)}/>
        )}

        {/* Left: chat history (acts as a drawer on narrow screens) */}
        <ChatHistory
          sessions={sortedSessions}
          currentId={currentSessionId}
          onSelect={handleSelectChat}
          onNew={() => { handleNewChat(); setHistoryDrawerOpen(false); }}
          onDelete={handleDeleteChat}
        />

        {/* Middle: chat */}
        <aside className="chat-panel">
          {!hasMessages ? (
            <div className="welcome">
              <div className="welcome-inner">
                <h1 className="greeting">
                  Where are you looking?
                </h1>
                <p className="greeting-sub">
                  Describe the home you want the way you would say it out loud.
                  I search live MLS listings, rank what fits, map them, and price
                  the monthly payment.
                </p>
                <div className="quick-grid">
                  {SUGGESTIONS.map((s, i) => (
                    <button key={i} className="quick" onClick={() => sendMessage(s.text)}>
                      <span className="quick-title">
                        <span className="quick-icon">{s.icon}</span>
                        {s.title}
                      </span>
                      <span className="quick-text">{s.text}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="messages">
              {messages.map((msg, i) => (
                msg.role === 'user' ? (
                  <div key={i} className="turn">
                    <div className="user-row">
                      <div className="user-msg">{msg.content}</div>
                    </div>
                  </div>
                ) : (
                  <AssistantTurn
                    key={i}
                    msg={msg}
                    activeId={activeProperty?.id}
                    onPropertyClick={pickProperty}
                    onFollowup={(text) => sendMessage(text === TRY_AGAIN ? messages[i - 1]?.content : text)}
                  />
                )
              ))}
              {loading && (
                <div className="turn">
                  <div className="assistant-row">
                    <div className="avatar"><Icons.Logo/></div>
                    <div className="assistant-body">
                      <div className="assistant-name">
                        HomeAgent <span className="stamp">working…</span>
                      </div>
                      <ThinkingBubble/>
                    </div>
                  </div>
                </div>
              )}
              <div ref={messagesEndRef}/>
            </div>
          )}

          <div className="input-region">
            <div className="input-wrap">
              <div className="input-shell">
                <textarea
                  ref={textareaRef}
                  className="chat-input"
                  placeholder="Ask about a city, a budget, a commute"
                  value={input}
                  onChange={e => setInput(e.target.value)}
                  onKeyDown={handleKey}
                  rows={1}
                  onInput={e => {
                    e.target.style.height = 'auto';
                    e.target.style.height = Math.min(e.target.scrollHeight, 160) + 'px';
                  }}
                />
                <button className="send-btn" onClick={() => sendMessage()} disabled={!input.trim() || loading}>
                  <Icons.ArrowUp/>
                </button>
              </div>
            </div>
          </div>
        </aside>

        {/* Right: map + strip */}
        <main className="map-region">
          <div className="map-main">
            <MapPanel
              properties={properties}
              activeId={activeProperty?.id}
              onPinClick={pickProperty}
            />
          </div>
          <div className={`strip ${properties.length === 0 ? 'empty' : ''}`}>
            {properties.length > 0 ? (
              properties.map((p, i) => (
                <StripCard
                  key={p.id || i}
                  prop={p}
                  active={activeProperty?.id === p.id}
                  onClick={pickProperty}
                />
              ))
            ) : (
              <div className="strip-empty">
                Listings will appear here. Click pins on the map or cards to focus a property.
              </div>
            )}
          </div>
        </main>
      </div>

      {mortgageModal && (
        <MortgageModal property={mortgageModal} onClose={() => setMortgageModal(null)}/>
      )}

      <ContactWidget/>
    </div>
  );
}
