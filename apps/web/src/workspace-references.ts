import type { ConversationReferenceInput } from '../../../packages/contracts/src/conversations';

export interface PreparedReference {
  id: string;
  label: string;
  reference: ConversationReferenceInput;
  note: string;
  insertions?: import('./workspace-drafts').ComposerInsertion[] | undefined;
}
export type ReferenceTab =
  'history' | 'resources' | 'requirements' | 'knowledge' | 'external';
