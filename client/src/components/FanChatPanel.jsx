import React, { useEffect, useRef, useState } from 'react';
import { MessageSquare, Send } from 'lucide-react';

export default function FanChatPanel({ user, messages, onSendMessage, onRequireAuth }) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const listRef = useRef(null);

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages.length]);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    if (!user) {
      onRequireAuth();
      return;
    }
    const trimmed = text.trim();
    if (!trimmed) return;

    setSending(true);
    try {
      await onSendMessage(trimmed);
      setText('');
    } catch (err) {
      setError(err.message || 'Could not send message');
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="card" aria-label="Live fan chat">
      <div className="card-header">
        <h2 className="card-title">
          <MessageSquare size={17} color="#38bdf8" />
          Fan Chat
        </h2>
        <span style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
          AI moderated &bull; 5 msgs / 10s
        </span>
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          <span>{error}</span>
        </div>
      )}

      <div className="chat-messages" ref={listRef}>
        {messages.length === 0 ? (
          <div className="empty-state">
            Stadium stands are quiet — drop a cheer to kick off fan chat!
          </div>
        ) : (
          messages.map((m, idx) => (
            <div key={m.id || m._id || idx} className="chat-bubble">
              <div className="chat-author">
                <span>
                  <strong>{m.userName}</strong>
                  {m.role === 'admin' && <span className="role-chip">Admin</span>}
                </span>
                <span>
                  {m.createdAt
                    ? new Date(m.createdAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })
                    : ''}
                </span>
              </div>
              <div>{m.text}</div>
            </div>
          ))
        )}
      </div>

      <form className="input-row" onSubmit={handleSubmit}>
        <label htmlFor="fan-chat-input" className="sr-only">
          Chat message
        </label>
        <input
          id="fan-chat-input"
          className="text-input"
          type="text"
          maxLength={500}
          placeholder={user ? 'Cheer your team...' : 'Log in to join fan chat...'}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button className="btn btn-primary" type="submit" disabled={sending} aria-label="Send message">
          <Send size={15} />
          Send
        </button>
      </form>
    </section>
  );
}
