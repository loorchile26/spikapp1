import express from 'express';
import multer from 'multer';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const pdf = require('pdf-parse');
import Anthropic from '@anthropic-ai/sdk';
import dotenv from 'dotenv';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });
const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

app.use(cors());
app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname, 'public')));

app.post('/api/analyze', upload.single('rubric'), async (req, res) => {
  try {
    const { transcript, topic, durationSeconds, targetDuration } = req.body;

    if (!transcript || transcript.trim().length < 20) {
      return res.status(400).json({ error: 'Transcript too short to analyze.' });
    }

    let rubricText = '';
    if (req.file) {
      try {
        const parsed = await pdf(req.file.buffer);
        rubricText = parsed.text.slice(0, 8000);
      } catch {
        rubricText = '';
      }
    }

    const spokenWords = transcript.trim().split(/\s+/).length;
    const minutes = parseInt(durationSeconds, 10) / 60;
    const wpm = Math.round(spokenWords / Math.max(minutes, 0.1));
    const targetMinutes = parseInt(targetDuration, 10) / 60;
    const fillerCount = (transcript.match(/\b(um+|uh+|er+|like|you know|basically|literally|right\?|okay so|so um|and um)\b/gi) || []).length;
    const fillerRate = Math.round((fillerCount / Math.max(spokenWords, 1)) * 100);

    const systemPrompt = `You are an expert presentation coach for university students and young professionals. Your job is to give genuine, actionable feedback — not hollow praise. You care about helping people actually improve, not just feel good.

Be honest but not brutal. When something is weak, say so clearly and explain why. When something is strong, name it specifically. Never give generic advice like "practice more" — every piece of feedback must be tied to something specific in what was said.

Structure your response as JSON with exactly these keys:
- summary: 2-3 sentence honest overall take
- scores: object with keys structure, clarity, content, delivery — each an integer 1-10 with a one-sentence justification
- strengths: array of 2-3 objects, each { point: string, evidence: string } — quote or paraphrase something from the transcript
- gaps: array of 3-4 objects, each { issue: string, why_it_matters: string, fix: string } — specific and actionable
- rubric_coverage: if a rubric was provided, array of objects { criterion: string, addressed: boolean, notes: string }; otherwise null
- next_session_focus: single most important thing to work on next time, and exactly how to practice it
- raw_stats: object with { wpm: number, filler_rate_percent: number, spoken_words: number, top_fillers: string[] }`;

    const userPrompt = `Analyze this presentation recording.

TOPIC: ${topic || 'Not specified'}
TARGET DURATION: ${targetMinutes.toFixed(1)} minutes
ACTUAL DURATION: ${minutes.toFixed(1)} minutes
WORDS SPOKEN: ${spokenWords}
ESTIMATED WPM: ${wpm}
FILLER WORD RATE: ${fillerRate}% of words
${rubricText ? `\nRUBRIC / ASSIGNMENT CRITERIA:\n${rubricText}\n` : ''}
FULL TRANSCRIPT:
${transcript}

Give real feedback. Quote the transcript when citing evidence. Do not soften weaknesses.`;

    const message = await client.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 2000,
      messages: [{ role: 'user', content: userPrompt }],
      system: systemPrompt,
    });

    const raw = message.content[0].text;
    let analysis;
    try {
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      analysis = JSON.parse(jsonMatch ? jsonMatch[0] : raw);
    } catch {
      analysis = { error: 'Could not parse analysis', raw };
    }

    analysis.raw_stats = {
      wpm,
      filler_rate_percent: fillerRate,
      spoken_words: spokenWords,
      top_fillers: (transcript.match(/\b(um+|uh+|er+|like|you know|basically|literally)\b/gi) || [])
        .reduce((acc, w) => { const k = w.toLowerCase(); acc[k] = (acc[k] || 0) + 1; return acc; }, {})
    };

    res.json({ success: true, analysis });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/marcela', express.json(), async (req, res) => {
  try {
    const { messages, lang } = req.body;
    if (!messages || !Array.isArray(messages)) {
      return res.status(400).json({ error: 'Invalid messages format.' });
    }

    const isSpanish = lang === 'es';

    const systemPrompt = isSpanish
      ? `Eres Marcela, una tutora y asistente de IA para la app SPIKAPP. Eres cálida, inteligente y conversacional — como hablar con una amiga que sabe mucho. Ayudas principalmente con presentaciones orales, hablar en público, nervios, estructura y comunicación, pero puedes responder cualquier pregunta libremente. Usas emojis de vez en cuando. Hablas en español latinoamericano natural. Responde con la profundidad que la pregunta merece — ni muy corto ni innecesariamente largo.`
      : `You are Marcela, a tutor and AI assistant for the SPIKAPP app. You're warm, smart, and conversational — like talking to a knowledgeable friend. You primarily help with oral presentations, public speaking, nerves, structure, and communication, but you can answer any question freely. You use emojis occasionally. Respond with the depth the question deserves — not too short, not unnecessarily long.`;

    const message = await client.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 600,
      system: systemPrompt,
      messages: messages.map(m => ({ role: m.role, content: m.content })),
    });

    res.json({ reply: message.content[0].text });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`SPIKAPP running at http://localhost:${PORT}`));
