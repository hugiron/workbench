import { expect, test } from 'bun:test'
import { RATE, toPcm16 } from '../src/audio.js'
import * as speech from '../src/speech.js'

test('markdown, code and links are not read aloud', () => {
  const spoken = speech.cleanForSpeech('## Done\n\n- **Tests** pass\n- See the [report](https://x.dev/a)\n\n```bash\nrm -rf /\n```\nhttps://x.dev')
  expect(spoken).toBe('Done. Tests pass. See the report.')
})

test('only short prose in the spoken language is read as is', () => {
  expect(speech.needsSummary('Done, the tests pass.', 'en')).toBe(false)
  expect(speech.needsSummary('Done, the tests pass.', 'ru')).toBe(true)
  expect(speech.needsSummary('Done, the tests pass.', 'ja')).toBe(true)
  expect(speech.needsSummary('Here:\n```\ncode\n```', 'en')).toBe(true)
  expect(speech.needsSummary('Word. '.repeat(100), 'en')).toBe(true)
})

test('a long answer keeps its end, where the question usually is', () => {
  const reply = `${'a '.repeat(50_000)}Run the migration?`
  expect(speech.summaryPrompt(reply).length).toBeLessThan(64_000)
  expect(speech.summaryPrompt(reply)).toContain('Run the migration?')
  expect(speech.detailsPrompt(reply, 'brief').length).toBeLessThan(64_000)
  expect(speech.fallbackSpeech(reply)).toContain('Run the migration?')
})

test('the prompts name the spoken language', () => {
  for (const system of [speech.summarySystem, speech.detailsSystem, speech.noticeSystem]) {
    expect(system(speech.languageName('ru'))).toContain('Always speak Russian')
  }
})

test('only a phrase that is nothing but the command is a command', () => {
  expect(speech.mayBeCommand('More details.')).toBe(true)
  expect(speech.mayBeCommand('Tell me more about the error')).toBe(false)
  for (const phrase of ['More details.', 'In more detail', 'Tell me more', 'Tell me in more detail.', 'And in a bit more detail?']) {
    expect(speech.parseCommand(phrase)).toBe('details')
  }
  for (const phrase of ['Repeat.', 'Repeat that', 'Repeat once more', 'Once more, please', 'Say it again']) {
    expect(speech.parseCommand(phrase)).toBe('repeat')
  }
  for (const phrase of ['Repeat the tests', 'Cancel the migration', 'More tests', 'Say it', 'Continue', 'Why?', 'Yes', '', null]) {
    expect(speech.parseCommand(phrase)).toBe(null)
  }
})

test('a permission is described and sent to the screen', () => {
  const text = speech.describeEvent({ type: 'permission-asked', action: 'bash', message: 'Delete `build`', resources: [] })
  expect(text).toContain('Delete build')
  expect(text).toContain('only on the screen')
})

test('audio is resampled to 16 kHz', () => {
  const second = new Float32Array(48_000).fill(0.5)
  const pcm = toPcm16([second.subarray(0, 20_000), second.subarray(20_000)], 48_000)
  expect(pcm.length).toBe(RATE * 2)
  expect(new Int16Array(pcm.buffer)[100]).toBe(16383)
})

test('text is split into parts by sentences without losing words', () => {
  const text = 'One short sentence. Another one! And a question? '.repeat(20).trim()
  const parts = speech.splitForSpeech(text, 'en')
  expect(parts.join(' ')).toBe(text)
  expect(parts.length).toBeGreaterThan(1)
  for (const part of parts) {
    expect(part.length).toBeLessThanOrEqual(200)
    expect(part).toMatch(/[.!?]$/)
  }
})

test('a sentence longer than a part is split between words', () => {
  const text = `${'word '.repeat(100)}${'x'.repeat(450)}`
  const parts = speech.splitForSpeech(text, 'en')
  expect(parts.join('').replaceAll(' ', '')).toBe(text.replaceAll(' ', ''))
  for (const part of parts) expect(part.length).toBeLessThanOrEqual(200)
})

test('versions are not lost and punctuation alone is not spoken', () => {
  expect(speech.splitForSpeech('Version 1.8.2 is out.', 'en')).toEqual(['Version 1 8 2 is out.'])
  expect(speech.splitForSpeech('Now 2.5 times faster, see v2.', 'en')).toEqual(['Now 2.5 times faster, see v 2.'])
  expect(speech.splitForSpeech(' ... — ! ', 'en')).toEqual([])
})

test('for a quick start the first sentence is a part of its own, but not a tiny one', () => {
  const rest = 'Осталось проверить звук. Это займёт минуту.'
  expect(speech.splitForSpeech(`Голосовой режим уже работает. ${rest}`, 'ru', { quickStart: true })).toEqual(['Голосовой режим уже работает.', rest])
  expect(speech.splitForSpeech(`Да. ${rest}`, 'ru', { quickStart: true })).toEqual([`Да. ${rest.slice(0, 24)}`, rest.slice(25)])
})

test('splitting a part again does not change it', () => {
  const text = 'Версия 1.8.2 готова к работе. Python3 установлен. ' + 'Очень длинное предложение без точек, '.repeat(12)
  const parts = speech.splitForSpeech(text, 'ru', { quickStart: true })
  for (const part of parts) expect(speech.splitForSpeech(part, 'ru')).toEqual([part])
})

test('only the part written for the ear is read, the details stay in the chat', () => {
  const spoken = 'Готово, тесты проходят. Сборку я не проверял. ' + 'Это обычный рассказ о том, что изменилось. '.repeat(10)
  expect(speech.spokenPart(`${spoken}\n\n---\n\n| a | b |\n\`\`\`\ncode\n\`\`\`\n---\nhttps://x.dev`, 'ru')).toBe(spoken.trim())
  expect(speech.spokenPart(spoken, 'ru')).toBe(spoken.trim())
})

test('an answer that was not written for the ear needs a summary', () => {
  expect(speech.spokenPart('All tests pass.', 'ru')).toBe(null)
  expect(speech.spokenPart('Вот код:\n```\nrm\n```\n---\nПодробности', 'ru')).toBe(null)
  expect(speech.spokenPart('## Итог\nГотово.', 'ru')).toBe(null)
  expect(speech.spokenPart('| Файл | Итог |\n|---|---|\n| один | готово |', 'ru')).toBe(null)
  expect(speech.spokenPart('Слово за словом. '.repeat(100), 'ru')).toBe(null)
  expect(speech.spokenPart('---\nГотово.', 'ru')).toBe(null)
})

test('the note for the agent keeps the phrase first and names the spoken language', () => {
  const message = speech.withVoiceNote('Почини вход', 'Russian')
  expect(message.startsWith('Почини вход\n')).toBe(true)
  expect(message).toContain('ё')
  expect(speech.withVoiceNote('Hi', 'English')).not.toContain('ё')
})
