/**
 * Conversation memory.
 *
 * Blueprint §08.4 and master prompt §17: conversations belong to a document
 * (or to an explicitly selected collection of documents), and they may be
 * used to RESOLVE a follow-up question — never as a substitute for fresh
 * retrieval. The distinction is enforced here: `history()` returns prior
 * questions and the subjects they established, but never the assistant's
 * prior answers as if they were source evidence.
 */
import { uid } from '../util.js';

/** Maximum turns kept per document. */
const MAX_TURNS = 60;

/**
 * A per-document conversation store.
 */
export class ConversationManager {
  constructor() {
    /** @type {Map<string, object>} key → conversation */
    this.conversations = new Map();
  }

  /** The key for a scope: one document, or a document collection. */
  static keyFor(scope) {
    if (!scope) return 'global';
    if (scope.type === 'collection') return 'collection:' + [...scope.documentIds].sort().join('|');
    return 'document:' + scope.documentId;
  }

  /** Get (or create) the conversation for a scope. */
  get(scope, create = true) {
    const key = ConversationManager.keyFor(scope);
    let convo = this.conversations.get(key);
    if (!convo && create) {
      convo = { id: uid('chat'), key, scope: { ...scope }, turns: [], createdAt: Date.now(), title: '' };
      this.conversations.set(key, convo);
    }
    return convo || null;
  }

  /**
   * Record a user question.
   * @param {object} scope
   * @param {string} question
   * @param {object} extra  { plan, items, scopeLabel }
   */
  addQuestion(scope, question, extra = {}) {
    const convo = this.get(scope);
    if (!convo) return null;
    const turn = {
      id: uid('t'),
      role: 'user',
      question: String(question || ''),
      at: Date.now(),
      intent: extra.plan ? extra.plan.intent : null,
      items: extra.items || null,
      scopeLabel: extra.scopeLabel || null,
    };
    convo.turns.push(turn);
    while (convo.turns.length > MAX_TURNS) convo.turns.shift();
    if (!convo.title) convo.title = String(question || '').slice(0, 60);
    return turn;
  }

  /**
   * Record an assistant answer — stored for display and export only. It is
   * marked so the retrieval layer can never mistake it for evidence.
   */
  addAnswer(scope, answer, extra = {}) {
    const convo = this.get(scope);
    if (!convo) return null;
    const turn = {
      id: uid('t'),
      role: 'assistant',
      text: String(answer || ''),
      at: Date.now(),
      citations: extra.citations || [],
      limitations: extra.limitations || [],
      coverage: extra.coverage || null,
      isEvidence: false,
    };
    convo.turns.push(turn);
    while (convo.turns.length > MAX_TURNS) convo.turns.shift();
    return turn;
  }

  /**
   * The turns used for reference resolution. Only user questions and their
   * resolved subjects are returned — assistant answers are excluded on purpose.
   */
  history(scope) {
    const convo = this.get(scope, false);
    if (!convo) return [];
    return convo.turns
      .filter((t) => t.role === 'user')
      .map((t) => ({ role: 'user', question: t.question, items: t.items, at: t.at }));
  }

  /** All turns, for rendering and export. */
  turns(scope) {
    const convo = this.get(scope, false);
    return convo ? convo.turns : [];
  }

  /** Start a new conversation for the scope (old one is dropped). */
  reset(scope) {
    const key = ConversationManager.keyFor(scope);
    this.conversations.delete(key);
    return this.get(scope);
  }

  /** Drop every conversation (the "clear history" action). */
  clearAll() {
    this.conversations.clear();
  }

  /**
   * Export a conversation as Markdown, with the citations rendered as
   * readable source references so the exported file is still checkable.
   */
  exportMarkdown(scope, citeResolver = (c) => `page ${(c.pageIndex ?? 0) + 1}`) {
    const convo = this.get(scope, false);
    if (!convo) return '';
    const out = [`# ${convo.title || 'Document conversation'}`, ''];
    for (const turn of convo.turns) {
      if (turn.role === 'user') {
        out.push(`**You:** ${turn.question}`, '');
      } else {
        out.push(`**Assistant:** ${turn.text}`, '');
        if (turn.citations && turn.citations.length) {
          const refs = turn.citations.filter((c) => c.resolved)
            .map((c) => `  - ${c.evidenceId} — ${citeResolver(c)}`)
            .join('\n');
          if (refs) out.push('Sources:', refs, '');
        }
        if (turn.limitations && turn.limitations.length) {
          out.push('Limitations:', ...turn.limitations.map((l) => `  - ${l}`), '');
        }
        if (turn.coverage) out.push(`Coverage: ${turn.coverage}`, '');
      }
    }
    return out.join('\n');
  }

  /** Export a conversation as JSON (machine-readable, includes citations). */
  exportJson(scope) {
    const convo = this.get(scope, false);
    if (!convo) return '{}';
    return JSON.stringify({
      id: convo.id,
      scope: convo.scope,
      title: convo.title,
      createdAt: convo.createdAt,
      turns: convo.turns.map((t) => ({
        role: t.role,
        text: t.question || t.text || '',
        at: t.at,
        intent: t.intent || null,
        citations: t.citations || null,
        limitations: t.limitations || null,
        coverage: t.coverage || null,
      })),
    }, null, 2);
  }
}

/** The shared manager used by the panel. */
export const conversations = new ConversationManager();
