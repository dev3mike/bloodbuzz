import type { HostId } from '../sim/types';
import lines from './lines.json';

export type Mood = Exclude<keyof typeof lines, 'chat'>;
export interface Line {
  id: string;
  host: HostId;
  text: string;
}

const files = import.meta.glob<string>('../assets/voice/*.mp3', {
  query: '?url',
  import: 'default',
  eager: true,
});
/** Address of each recording by line id. */
export const recordings = new Map(
  Object.entries(files).map(([path, url]) => [/([^/]+)\.mp3$/.exec(path)![1], url]),
);

/** Short conversations for quiet moments. */
export const talks: Line[][] = lines.chat.map((talk, i) =>
  talk.map(([host, text], k) => ({ id: `chat_${i}_${k}`, host: host as HostId, text })),
);

export function reactions(mood: Mood, host: HostId): Line[] {
  const texts = (lines[mood] as Partial<Record<HostId, string[]>>)[host] ?? [];
  return texts.map((text, i) => ({ id: `${mood}_${host}_${i}`, host, text }));
}
