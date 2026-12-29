import assert from 'node:assert/strict';

// 在事件冒泡时读取写入的数据，避免并发用例相互覆盖系统剪贴板。
export async function copied(page, shortcut = process.platform === 'darwin' ? 'Meta+c' : 'Control+c') {
  const eventName = shortcut.endsWith('+x') ? 'cut' : 'copy';
  await page.evaluate(name => {
    window.copyResult = null;
    document.addEventListener(name, event => {
      const data = event.clipboardData;
      window.copyResult = { types: data.types, text: data.getData('text/plain') };
    }, { once: true });
  }, eventName);
  await page.keyboard.press(shortcut);
  const result = await page.waitForFunction(() => window.copyResult);
  const { types, text } = await result.jsonValue();
  assert.deepEqual(types, ['text/plain']);
  return text.replaceAll('\r\n', '\n');
}
