import { expect, test } from 'bun:test'
import { RATE, toPcm16 } from '../src/audio.js'
import * as speech from '../src/speech.js'

test('markdown, code and links are not read aloud', () => {
  const spoken = speech.cleanForSpeech('## Готово\n\n- **Тесты** проходят\n- Смотри [отчёт](https://x.dev/a)\n\n```bash\nrm -rf /\n```\nhttps://x.dev')
  expect(spoken).toBe('Готово. Тесты проходят. Смотри отчёт. ссылка')
})

test('short prose is read as is, code and long text are summarized', () => {
  expect(speech.needsSummary('Готово, тесты проходят.')).toBe(false)
  expect(speech.needsSummary('Done, tests pass.')).toBe(true)
  expect(speech.needsSummary('Вот:\n```\ncode\n```')).toBe(true)
  expect(speech.needsSummary('Слово. '.repeat(100))).toBe(true)
})

test('a long answer keeps its end, where the question usually is', () => {
  const reply = `${'а '.repeat(50_000)}Запускать миграцию?`
  expect(speech.summaryPrompt(reply).length).toBeLessThan(64_000)
  expect(speech.summaryPrompt(reply)).toContain('Запускать миграцию?')
  expect(speech.detailsPrompt(reply, 'кратко').length).toBeLessThan(64_000)
  expect(speech.fallbackSpeech(reply)).toContain('Запускать миграцию?')
})

test('only a bare command is a command', () => {
  expect(speech.voiceCommand('Подробнее.')).toBe('details')
  expect(speech.voiceCommand('Повтори ещё раз')).toBe('repeat')
  expect(speech.voiceCommand('Отмена')).toBe('cancel')
  expect(speech.voiceCommand('Повтори тесты')).toBe(null)
  expect(speech.voiceCommand('Подробнее опиши ошибку')).toBe(null)
})

test('a permission is described and sent to the screen', () => {
  const text = speech.describeEvent({ type: 'permission-asked', action: 'bash', message: 'Удалить `build`', resources: [] })
  expect(text).toContain('Удалить build')
  expect(text).toContain('только на экране')
})

test('audio is resampled to 16 kHz', () => {
  const second = new Float32Array(48_000).fill(0.5)
  const pcm = toPcm16([second.subarray(0, 20_000), second.subarray(20_000)], 48_000)
  expect(pcm.length).toBe(RATE * 2)
  expect(new Int16Array(pcm.buffer)[100]).toBe(16383)
})
