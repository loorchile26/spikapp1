import Anthropic from '@anthropic-ai/sdk';

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

export const handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: 'Method Not Allowed' };
  }

  try {
    const { transcript, topic, durationSeconds, targetDuration, rubricText, lang } = JSON.parse(event.body);

    if (!transcript || transcript.trim().length < 20) {
      return { statusCode: 400, body: JSON.stringify({ error: 'Transcript too short.' }) };
    }

    const spokenWords = transcript.trim().split(/\s+/).length;
    const minutes = parseInt(durationSeconds, 10) / 60;
    const wpm = Math.round(spokenWords / Math.max(minutes, 0.1));
    const targetMinutes = parseInt(targetDuration, 10) / 60;
    const fillerCount = (transcript.match(/\b(um+|uh+|er+|like|you know|basically|literally|o sea|este+|pues+|bueno)\b/gi) || []).length;
    const fillerRate = Math.round((fillerCount / Math.max(spokenWords, 1)) * 100);

    const isSpanish = lang === 'es';

    const systemPrompt = isSpanish
      ? `Eres un coach experto en presentaciones orales para estudiantes universitarios y jóvenes profesionales. Tu trabajo es dar retroalimentación genuina y accionable — no elogios vacíos. Te importa que la persona mejore de verdad.

Sé honesto pero no brutal. Cuando algo está débil, dilo claramente y explica por qué. Cuando algo está bien, nómbralo específicamente. Nunca des consejos genéricos — cada punto debe estar ligado a algo específico de lo que se dijo.

Estructura tu respuesta como JSON con exactamente estas claves:
- summary: 2-3 oraciones honestas sobre la presentación en general
- scores: objeto con claves structure, clarity, content, delivery — cada uno un entero 1-10 con una justificación de una oración
- strengths: array de 2-3 objetos, cada uno { point: string, evidence: string } — cita o parafrasea algo de la transcripción
- gaps: array de 3-4 objetos, cada uno { issue: string, why_it_matters: string, fix: string } — específico y accionable
- rubric_coverage: si se proporcionó rúbrica, array de { criterion: string, addressed: boolean, notes: string }; si no, null
- next_session_focus: la única cosa más importante en la que trabajar la próxima vez, y exactamente cómo practicarla
- raw_stats: objeto con { wpm: number, filler_rate_percent: number, spoken_words: number, top_fillers: object }`
      : `You are an expert presentation coach for university students and young professionals. Your job is to give genuine, actionable feedback — not hollow praise.

Be honest but not brutal. When something is weak, say so clearly and explain why. When something is strong, name it specifically. Never give generic advice — every piece of feedback must be tied to something specific in what was said.

Structure your response as JSON with exactly these keys:
- summary: 2-3 sentence honest overall take
- scores: object with keys structure, clarity, content, delivery — each an integer 1-10 with a one-sentence justification
- strengths: array of 2-3 objects, each { point: string, evidence: string } — quote or paraphrase from the transcript
- gaps: array of 3-4 objects, each { issue: string, why_it_matters: string, fix: string } — specific and actionable
- rubric_coverage: if rubric provided, array of { criterion: string, addressed: boolean, notes: string }; otherwise null
- next_session_focus: single most important thing to work on next time, and exactly how to practice it
- raw_stats: object with { wpm: number, filler_rate_percent: number, spoken_words: number, top_fillers: object }`;

    const userPrompt = isSpanish
      ? `Analiza esta presentación grabada.

TEMA: ${topic || 'No especificado'}
DURACIÓN OBJETIVO: ${targetMinutes.toFixed(1)} minutos
DURACIÓN REAL: ${minutes.toFixed(1)} minutos
PALABRAS HABLADAS: ${spokenWords}
PALABRAS POR MINUTO ESTIMADAS: ${wpm}
TASA DE MULETILLAS: ${fillerRate}% de las palabras
${rubricText ? `\nRÚBRICA / CRITERIOS:\n${rubricText}\n` : ''}
TRANSCRIPCIÓN COMPLETA:
${transcript}

Da retroalimentación real. Cita la transcripción como evidencia. No suavices las debilidades.`
      : `Analyze this presentation recording.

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
      system: systemPrompt,
      messages: [{ role: 'user', content: userPrompt }],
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
      top_fillers: (transcript.match(/\b(um+|uh+|er+|like|you know|basically|literally|o sea|este+|pues+|bueno)\b/gi) || [])
        .reduce((acc, w) => { const k = w.toLowerCase(); acc[k] = (acc[k] || 0) + 1; return acc; }, {})
    };

    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
      body: JSON.stringify({ success: true, analysis }),
    };
  } catch (err) {
    console.error(err);
    return {
      statusCode: 500,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: err.message }),
    };
  }
};
