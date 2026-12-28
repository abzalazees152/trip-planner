import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { z } from 'zod';
import { getMcpClient, getMcpConnectionMode, listMcpTools, callMcpTool } from './server/mcpClient';
import { generateCompleteTrip, runTravelAgentChat } from './server/travelAgent';
import { getVoiceStatus, synthesizeSpeech, transcribeAudio, VoiceServiceError } from './server/voiceService';
import { isMapsConfigured, MapsApiError } from './server/googleMapsService';
import { isGeminiConfigured, isRateLimitError } from './server/geminiClient';
import { validateTripForm } from './src/utils/tripMath';
import type { TripFormData } from './src/types/trip';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '10mb' }));

// Security headers without breaking AI Studio iframe embedding
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

const TripFormSchema = z.object({
  origin: z.string().trim().min(2).max(160),
  destination: z.string().trim().min(2).max(160),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  returnDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  travellers: z.coerce.number().int().min(1).max(30),
  budget: z.coerce.number().min(1000).max(50_000_000),
  preferences: z
    .array(
      z.enum([
        'Adventure',
        'Nature',
        'Historical Places',
        'Beaches',
        'Shopping',
        'Food',
        'Family Trip',
        'Religious Places',
      ])
    )
    .min(1),
  transportation: z.enum(['Car', 'Bus', 'Train', 'Flight', 'Bike']),
});

const ALLOWED_DIRECT_MCP_TOOLS = new Set([
  'search_destination',
  'search_places',
  'get_directions',
  'calculate_distance',
  'find_nearby_places',
  'find_hotels',
  'find_restaurants',
  'estimate_trip_cost',
  'generate_itinerary',
]);

app.get('/api/health', async (_req, res) => {
  try {
    await getMcpClient();
    const voice = getVoiceStatus();
    res.json({
      status: 'ok',
      mapsConfigured: isMapsConfigured(),
      geminiConfigured: isGeminiConfigured(),
      mcpMode: getMcpConnectionMode(),
      voice,
    });
  } catch (err) {
    res.status(500).json({
      status: 'error',
      error: err instanceof Error ? err.message : 'Health check failed.',
    });
  }
});

app.get('/api/mcp/tools', async (_req, res) => {
  try {
    const tools = await listMcpTools();
    res.json({ tools, mode: getMcpConnectionMode() });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to list MCP tools.',
    });
  }
});

app.post('/api/mcp/call', async (req, res) => {
  const schema = z.object({
    name: z.string().min(1),
    arguments: z.record(z.string(), z.unknown()).default({}),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid MCP tool request.', details: parsed.error.flatten() });
    return;
  }
  if (!ALLOWED_DIRECT_MCP_TOOLS.has(parsed.data.name)) {
    res.status(400).json({ error: `Tool "${parsed.data.name}" is not allowed on this endpoint.` });
    return;
  }

  try {
    const result = await callMcpTool<Record<string, unknown>>(parsed.data.name, parsed.data.arguments);
    if (result.isError) {
      const status = typeof result.data.status === 'number' ? result.data.status : 502;
      res.status(status).json({
        error: result.data.error || 'Tool call failed.',
        code: result.data.code,
        quotaExceeded: Boolean(result.data.quotaExceeded),
        trace: result.trace,
      });
      return;
    }
    res.json({ data: result.data, trace: result.trace });
  } catch (err) {
    if (err instanceof MapsApiError) {
      res.status(err.status).json({ error: err.message, code: err.code, quotaExceeded: err.quotaExceeded });
      return;
    }
    res.status(500).json({ error: err instanceof Error ? err.message : 'MCP tool invocation failed.' });
  }
});

app.post('/api/trips/generate', async (req, res) => {
  const parsed = TripFormSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Please check your trip details and try again.',
      details: parsed.error.flatten(),
    });
    return;
  }

  const domainErrors = validateTripForm(parsed.data as TripFormData);
  if (Object.keys(domainErrors).length > 0) {
    res.status(400).json({ error: Object.values(domainErrors)[0], fieldErrors: domainErrors });
    return;
  }

  try {
    const trip = await generateCompleteTrip(parsed.data as TripFormData);
    res.json({ trip });
  } catch (err) {
    if (err instanceof MapsApiError) {
      res.status(err.status).json({
        error: err.message,
        code: err.code,
        quotaExceeded: err.quotaExceeded,
      });
      return;
    }
    if (isRateLimitError(err)) {
      res.status(429).json({
        error: 'The AI model temporarily reached its rate limit. Please wait a moment and try again.',
        code: 'RATE_LIMITED',
      });
      return;
    }
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Unable to generate trip itinerary.',
    });
  }
});

app.post('/api/agent/chat', async (req, res) => {
  const schema = z.object({
    message: z.string().trim().min(1).max(1500),
    history: z
      .array(
        z.object({
          role: z.enum(['user', 'assistant']),
          content: z.string().max(4000),
        })
      )
      .optional(),
    tripContext: z
      .object({
        origin: z.string().optional(),
        destination: z.string().optional(),
        days: z.number().optional(),
        budget: z.number().optional(),
        travellers: z.number().optional(),
        transportation: z.enum(['Car', 'Bus', 'Train', 'Flight', 'Bike']).optional(),
        preferences: z.array(z.string()).optional(),
      })
      .optional(),
    userLocation: z
      .object({
        lat: z.number().min(-90).max(90),
        lng: z.number().min(-180).max(180),
      })
      .optional(),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid chat message payload.' });
    return;
  }

  try {
    const result = await runTravelAgentChat(parsed.data);
    res.json(result);
  } catch (err) {
    if (isRateLimitError(err)) {
      res.status(429).json({
        error: 'The AI assistant temporarily reached its rate limit. Please try again in a few moments.',
        code: 'RATE_LIMITED',
      });
      return;
    }
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Travel agent failed to respond.',
    });
  }
});

app.get('/api/voice/status', (_req, res) => {
  res.json(getVoiceStatus());
});

app.post('/api/voice/tts', async (req, res) => {
  const schema = z.object({
    text: z.string().trim().min(1).max(2500),
    engine: z.enum(['elevenlabs', 'gemini', 'auto']).default('auto'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid text-to-speech request.' });
    return;
  }

  try {
    const result = await synthesizeSpeech(parsed.data.text, { engine: parsed.data.engine });
    res.json(result);
  } catch (err) {
    if (err instanceof VoiceServiceError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    res.status(500).json({ error: err instanceof Error ? err.message : 'Speech synthesis failed.' });
  }
});

app.post('/api/voice/stt', async (req, res) => {
  const schema = z.object({
    audio: z.string().min(10),
    mimeType: z.string().default('audio/webm'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid speech-to-text audio payload.' });
    return;
  }

  try {
    const result = await transcribeAudio(parsed.data.audio, parsed.data.mimeType);
    res.json(result);
  } catch (err) {
    if (err instanceof VoiceServiceError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    res.status(500).json({ error: err instanceof Error ? err.message : 'Transcription failed.' });
  }
});

async function startServer() {
  // Initialize built-in MCP client/server eagerly
  getMcpClient().catch((err) => {
    console.error('Failed to initialize MCP client:', err);
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const fallbackDist = path.resolve(__dirname);
    const staticRoot = fs.existsSync(path.join(distDir, 'index.html')) ? distDir : fallbackDist;
    app.use(express.static(staticRoot));
    app.get(/^(?!\/api).*/, (_req, res) => {
      res.sendFile(path.join(staticRoot, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`AI Smart Trip Planner running on http://localhost:${PORT}`);
  });
}

startServer();
