import type { LiveChannel, LiveSourceConfig } from './types';
import channels from './curated-live-channels.json';

/** 人工筛选并验证的清单随仓库更新，不自动导入上游全部频道。 */
export const curatedLiveSource: LiveSourceConfig = {
  key: 'curated_iptv_org_v1',
  name: '04320 精选直播',
  url: 'https://raw.githubusercontent.com/JackLwfy/04320tv/main/public/live/curated.m3u',
};

/** 与站点一同发布，不让首屏等待外部订阅服务；旧订阅 URL 保留为兼容标识。 */
export const curatedLiveChannels: LiveChannel[] = channels;

/** 默认台失效时只在这三个中文节目之间有限兜底，不是同台备用线路。 */
export const defaultLiveChannelUrls: string[] = curatedLiveChannels.slice(0, 3).map(c => c.url);

/** 仅精确匹配受控标识；其它 URL 仍需走常规校验和订阅拉取。 */
export function isCuratedLiveSource(url: string): boolean {
  return url === curatedLiveSource.url || url === 'https://04320.com/live/curated.m3u';
}

export function isCuratedLiveEnabled(): boolean {
  return !['false', '0'].includes(process.env.CURATED_LIVE_ENABLED?.trim().toLowerCase() ?? '');
}
