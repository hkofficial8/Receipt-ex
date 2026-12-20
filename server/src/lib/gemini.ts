/**
 * Purpose: The only module that talks to the Gemini API and reads GEMINI_API_KEY.
 * Called by: extractReceipt in extraction/extraction.service.ts.
 * Data source: Image bytes from the caller, plus GEMINI_API_KEY and GEMINI_MODEL from the environment.
 * Awaits: One HTTPS generateContent call. On failure the SDK throws; this function does not classify it.
 * Downstream calls: GoogleGenAI.models.generateContent.
 * Imports that matter: @google/genai is the official SDK. responseJsonSchema is how this
 * package version (2.28.0) sends an explicit JSON schema. generateContent does not accept
 * responseFormat; that field is on a different config and is marked unsupported for the Gemini API.
 */

import { GoogleGenAI, ThinkingLevel } from "@google/genai";
import { ExtractionError } from "../extraction/extraction.errors.js";

const DEFAULT_MODEL = "gemini-3.5-flash-lite";

export type GeminiTextResult = {
  text: string | undefined;
  finishReason: string | undefined;
  blocked: boolean;
};

let client: GoogleGenAI | undefined;

/**
 * Purpose: Build the Gemini client once, after the key is known to exist.
 * Called by: requestReceiptExtraction.
 * Data source: process.env.GEMINI_API_KEY.
 * Awaits: Nothing. Construction does not open a connection.
 * Downstream calls: GoogleGenAI constructor.
 */
function getClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new ExtractionError("GEMINI_REQUEST_REJECTED", "GEMINI_API_KEY is not set", {
      retryable: false,
    });
  }

  if (!client) {
    client = new GoogleGenAI({ apiKey });
  }

  return client;
}

/**
 * Purpose: Send one image and a prompt, and return the model's text plus why it stopped.
 * Called by: extractReceipt.
 * Data source: Image bytes, MIME type, prompt, and the hand-written JSON schema.
 * Awaits: The Gemini HTTPS call. The abort signal cancels it after input.timeoutMs.
 *   The event loop is not blocked while that request is in flight.
 *   Timeout, rate limit, and HTTP errors are thrown for the service to classify.
 * Downstream calls: ai.models.generateContent.
 */
export async function requestReceiptExtraction(input: {
  imageBytes: Buffer;
  mimeType: string;
  prompt: string;
  responseJsonSchema: unknown;
  timeoutMs: number;
}): Promise<GeminiTextResult> {
  const ai = getClient();
  const model = process.env.GEMINI_MODEL || DEFAULT_MODEL;

  const response = await ai.models.generateContent({
    model,
    contents: [
      {
        role: "user",
        parts: [
          {
            inlineData: {
              mimeType: input.mimeType,
              data: input.imageBytes.toString("base64"),
            },
          },
          { text: input.prompt },
        ],
      },
    ],
    config: {
      maxOutputTokens: 4096,
      // gemini-3.5-flash-lite rejects thinkingBudget, including 0, with HTTP 400.
      // MINIMAL is the documented level for structured JSON extraction. temperature is omitted because this model ignores it.
      thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
      responseMimeType: "application/json",
      responseJsonSchema: input.responseJsonSchema,
      abortSignal: AbortSignal.timeout(input.timeoutMs),
    },
  });

  const candidate = response.candidates?.[0];

  return {
    text: response.text,
    finishReason: candidate?.finishReason,
    blocked: response.promptFeedback?.blockReason !== undefined,
  };
}
