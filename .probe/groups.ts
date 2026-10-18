import { readFileSync } from 'node:fs';
import { normalizeSessionGroups, sessionGroupBlocks } from '../src/logic/sessionGroups';

const doc = JSON.parse(readFileSync('/home/smoothmarx/.hermes/plugins/personae/state/ui-state.json', 'utf8'));
const shared = doc.keys['session-groups-v1'].entries.default.value;
console.log('server slice:', JSON.stringify(shared));
const model = normalizeSessionGroups({ default: shared });
console.log('normalised:', JSON.stringify(model));
const ids = Object.keys(shared.members);
const blocks = sessionGroupBlocks(ids, model, 'default');
console.log('blocks:', JSON.stringify(blocks.map((b: any) => ({ id: b.id, name: b.name, n: b.sessionIds.length }))));
