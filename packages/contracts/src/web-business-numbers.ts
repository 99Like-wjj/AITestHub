import {z} from 'zod';
import {businessNumberResultSchema} from './business-numbers.js';
import {idSchema} from './base.js';

// A diagnostic is opened by run ID. Keep the authoritative run reference
// and its draft locator separate from one another and from the SDK wire format.
export const webBusinessNumbersSchema=businessNumberResultSchema.extend({
  diagnostics:z.array(z.strictObject({runId:idSchema,code:z.string().regex(/^DBG-\d{8}-\d{4,}$/)})).max(2000),
});
