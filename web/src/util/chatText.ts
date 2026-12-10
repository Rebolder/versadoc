const damagedQuestion = /^\?+(?:\s+\?+)*$/;

export function displayChatText(value: string | null | undefined): string {
  const text = value?.trim() ?? '';
  return !text || damagedQuestion.test(text) ? 'Текст вопроса повреждён' : text;
}
