/**
 * Purpose: The Gemini response schema and the Zod schema that checks the same shape.
 * Called by: lib/gemini.ts (JSON schema) and extraction.service.ts (Zod).
 * Data source: None. These are declarations.
 * Awaits: Nothing.
 * Downstream calls: None.
 * Imports that matter: zod, because TypeScript types disappear at runtime and model output is untrusted.
 *
 * The JSON schema constrains Gemini's shape. Zod still runs afterwards, because a schema
 * does not prove the amounts are real rupee strings or that the date exists.
 */

import { z } from "zod";

export const geminiReceiptJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["merchant", "date", "subtotal", "tax", "total", "items"],
  properties: {
    merchant: {
      type: ["string", "null"],
      description: "Store or merchant name as printed. Null if unreadable.",
    },
    date: {
      type: ["string", "null"],
      description: "Purchase date as YYYY-MM-DD. Null if unreadable.",
    },
    subtotal: {
      type: ["string", "null"],
      description:
        "Subtotal in rupees as a decimal string such as 1234.50. Null if unreadable. Do not convert to paise.",
    },
    tax: {
      type: ["string", "null"],
      description: "Tax in rupees as a decimal string such as 12.00. Null if unreadable.",
    },
    total: {
      type: ["string", "null"],
      description: "Total in rupees as a decimal string such as 1246.50. Null if unreadable.",
    },
    items: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "quantity", "amount"],
        properties: {
          name: {
            type: "string",
            description: "Line item name as printed.",
          },
          quantity: {
            type: ["number", "null"],
            description: "Quantity as a number. Null if not printed.",
          },
          amount: {
            type: ["string", "null"],
            description: "Line amount in rupees as a decimal string. Null if unreadable.",
          },
        },
      },
    },
  },
} as const;

const rawLineItemSchema = z.object({
  name: z.string().trim().min(1).max(200),
  quantity: z.number().finite().min(0).nullable(),
  amount: z.string().nullable(),
});

/**
 * Shape Gemini is supposed to return, before rupee strings become paise.
 * A null total is valid. A nonsense total string is not.
 */
export const rawReceiptSchema = z.object({
  merchant: z.string().trim().max(200).nullable(),
  date: z.string().nullable(),
  subtotal: z.string().nullable(),
  tax: z.string().nullable(),
  total: z.string().nullable(),
  items: z.array(rawLineItemSchema),
});

export type RawReceipt = z.infer<typeof rawReceiptSchema>;

export type ExtractedLineItem = {
  name: string;
  quantity: number | null;
  amountPaise: number | null;
};

export type ExtractedReceipt = {
  merchant: string | null;
  date: string | null;
  subtotalPaise: number | null;
  taxPaise: number | null;
  totalPaise: number | null;
  items: ExtractedLineItem[];
  warnings: string[];
};
