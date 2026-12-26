import React, { useState } from 'react';
import { Bot, Sparkles } from 'lucide-react';

const SAMPLE_QUESTIONS = [
  'Who is the top scorer?',
  'Who took the most wickets?',
  'What is the current score and run rate?',
  'How many runs in over 1?',
  'What is the weather at the stadium?',
];

export default function AskMatchPanel({ onAsk }) {
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState('');
  const [qaHistory, setQaHistory] = useState([]);

  async function submitQuestion(qText) {
    const cleaned = qText.trim();
    if (!cleaned) return;
    setError('');
    setAsking(true);
    try {
      const res = await onAsk(cleaned);
      setQaHistory((prev) => [{ q: cleaned, a: res.answer, source: res.source }, ...prev]);
      setQuestion('');
    } catch (err) {
      setError(err.message || 'Failed to query match data');
    } finally {
      setAsking(false);
    }
  }

  return (
    <section className="card" aria-label="Ask the match AI analyst">
      <div className="card-header">
        <h2 className="card-title">
          <Bot size={17} color="#00d084" />
          Ask the Match
        </h2>
        <span style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
          100% Data Grounded
        </span>
      </div>

      <div className="chips-row">
        {SAMPLE_QUESTIONS.map((sample) => (
          <button
            key={sample}
            type="button"
            className="chip-btn"
            disabled={asking}
            onClick={() => submitQuestion(sample)}
          >
            {sample}
          </button>
        ))}
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          <span>{error}</span>
        </div>
      )}

      <form
        className="input-row"
        style={{ marginBottom: 12 }}
        onSubmit={(e) => {
          e.preventDefault();
          submitQuestion(question);
        }}
      >
        <label htmlFor="ask-match-input" className="sr-only">
          Ask a question about this match
        </label>
        <input
          id="ask-match-input"
          className="text-input"
          type="text"
          maxLength={400}
          placeholder="Ask about scores, batters, bowlers, or overs..."
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
        />
        <button className="btn btn-primary" type="submit" disabled={asking || !question.trim()}>
          <Sparkles size={15} />
          {asking ? 'Checking...' : 'Ask'}
        </button>
      </form>

      {qaHistory.length === 0 ? (
        <div className="empty-state">
          Ask any stats question backed strictly by stored ball-by-ball match records.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 280, overflowY: 'auto' }}>
          {qaHistory.map((item, idx) => (
            <div key={idx} className="chat-bubble">
              <div style={{ fontSize: '0.76rem', color: 'var(--sky)', fontWeight: 700, marginBottom: 4 }}>
                Q: {item.q}
              </div>
              <div style={{ fontSize: '0.84rem', lineHeight: 1.45 }}>{item.a}</div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
