import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Voice notes with the browser's built-in Web Speech API (free, no keys). Supported in Chrome,
 * Edge and Safari; Firefox does not offer it, so the button is hidden there.
 */
interface RecognitionResult {
  isFinal: boolean;
  0: { transcript: string };
}
interface RecognitionEvent {
  resultIndex: number;
  results: ArrayLike<RecognitionResult>;
}
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((event: RecognitionEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
}
type RecognitionConstructor = new () => Recognition;

function recognitionConstructor(): RecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const scope = window as unknown as {
    SpeechRecognition?: RecognitionConstructor;
    webkitSpeechRecognition?: RecognitionConstructor;
  };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
}

const ERROR_MESSAGES: Record<string, string> = {
  'not-allowed': 'Microphone access is blocked. Allow it in your browser’s site settings.',
  'service-not-allowed': 'Voice input is turned off in this browser.',
  'no-speech': 'We didn’t hear anything. Try again a little closer to the microphone.',
  'audio-capture': 'No microphone was found.',
  network: 'Voice input needs an internet connection in this browser.',
};

export const SPEECH_LANGUAGES = [
  { code: 'en-IN', label: 'English (India)' },
  { code: 'hi-IN', label: 'हिन्दी (Hindi)' },
  { code: 'en-US', label: 'English (US)' },
] as const;

export function useSpeechToText(onText: (text: string) => void) {
  const [supported] = useState(() => recognitionConstructor() !== null);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [error, setError] = useState<string | null>(null);
  const recognition = useRef<Recognition | null>(null);
  const onTextRef = useRef(onText);

  useEffect(() => {
    onTextRef.current = onText;
  }, [onText]);

  useEffect(() => () => recognition.current?.abort(), []);

  const stop = useCallback(() => recognition.current?.stop(), []);

  const start = useCallback((lang: string) => {
    const Constructor = recognitionConstructor();
    if (!Constructor || recognition.current) return;
    const instance = new Constructor();
    instance.lang = lang;
    instance.continuous = true;
    instance.interimResults = true;
    instance.onresult = (event) => {
      let pending = '';
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index];
        if (!result) continue;
        if (result.isFinal) onTextRef.current(result[0].transcript.trim());
        else pending += result[0].transcript;
      }
      setInterim(pending);
    };
    instance.onerror = (event) =>
      setError(ERROR_MESSAGES[event.error] ?? 'Voice input stopped. Please try again.');
    instance.onend = () => {
      recognition.current = null;
      setListening(false);
      setInterim('');
    };
    recognition.current = instance;
    setError(null);
    setListening(true);
    instance.start();
  }, []);

  return { supported, listening, interim, error, start, stop };
}
