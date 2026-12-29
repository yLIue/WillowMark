import { countText, type TextSource } from './statistics';

self.onmessage = ({ data }: MessageEvent<TextSource>) => {
  self.postMessage(countText(data));
};
