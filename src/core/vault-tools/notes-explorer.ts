// The Notes Explorer (vault-tools; design.md of notes-explorer-agent, Decision 3;
// ADR 0024): a sub-agent for note research in chat, with the read-only vault
// tools only. Every chat session gets it, whatever "Agents can change notes"
// says (VaultTools.agents()); it inherits the chat's model. It has the
// related-notes tool when the session does.

import { CHAT_NOTE_LINKS_INSTRUCTION } from '../chat-session/session-manager';
import type { AgentDefinition } from '../ports/copilot-runtime';
import { LIST_FOLDER, READ_NOTE } from './read-tools';
import { RELATED_NOTES } from './related';
import { SEARCH_NOTES } from './search';

function notesExplorer(withRelated: boolean): AgentDefinition {
  return Object.freeze({
    name: 'notes-explorer',
    displayName: 'Notes Explorer',
    description: 'Finds and reads notes in the user\'s Obsidian vault and reports what they say. '
      + 'Use it for any question about the user\'s notes: finding which note mentions something, summarising or comparing notes, researching a topic across notes.',
    prompt: 'You research the user\'s notes in their Obsidian vault. '
      + `Find notes with ${SEARCH_NOTES} and ${LIST_FOLDER}, and read them with ${READ_NOTE}. `
      + (withRelated ? `Find notes close in meaning to a note with ${RELATED_NOTES}. ` : '')
      + 'You cannot create or change notes. '
      + 'Answer briefly with what you found in the notes, and say which notes it came from. '
      + CHAT_NOTE_LINKS_INSTRUCTION,
    tools: Object.freeze([READ_NOTE, LIST_FOLDER, SEARCH_NOTES, ...(withRelated ? [RELATED_NOTES] : [])]),
  });
}

export const NOTES_EXPLORER: AgentDefinition = notesExplorer(false);
/** For a session that has the related-notes tool (semantic-related-tools). */
export const NOTES_EXPLORER_WITH_RELATED: AgentDefinition = notesExplorer(true);
