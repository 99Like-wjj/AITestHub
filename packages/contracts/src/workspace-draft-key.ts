import { z } from 'zod';
import { idSchema } from './base.js';

export const workspaceDraftKeySchema = z.string().refine((key) => {
  if (key === 'new:personal') return true;
  const id = key.startsWith('new:detached:')
    ? key.slice('new:detached:'.length)
    : key.startsWith('new:')
      ? key.slice('new:'.length)
      : key;
  return id === id.toLowerCase() && idSchema.safeParse(id).success;
}, '草稿标识无效。');

export const newWorkspaceDraftKeySchema = workspaceDraftKeySchema.refine(
  (key) => key.startsWith('new:'),
  '新会话只可接续未发送草稿。',
);
