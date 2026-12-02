import { z } from 'zod';

export const queryPageSizes = [10, 20, 50, 100, 200] as const;
export const queryPageSizeSchema = z.literal(queryPageSizes);
