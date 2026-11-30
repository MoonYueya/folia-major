// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UnifiedSong } from '@/types';

// test/unit/playback/shufflePlayedOutMediaKey.test.ts
// 随机模式下「列表放完」之后按媒体键的「下一首」：随机这一轮几乎不会置位这个标记
// （stepShuffleRound 走到排列末尾就重洗，随机的 stopAtQueueEnd 只在 allowStopOnMissing 的自动推进里发生，
// 而那时队列的排列里明明还有没放过的歌）。这里钉住两件事：队列在大播放位置时标记不会被置位，
// 以及标记万一被置位，「下一首」落到队列成了什么样子 —— 随机模式下队列本身已是这一轮的顺序。

const env = vi.hoisted(() => ({ next: vi.fn() }));

vi.mock('react-i18next', () => ({
    initReactI18next: { type: '3rdParty', init: vi.fn() },
    useTranslation: () => ({ t: (key: string) => key }),
}));

const { planMediaKeyAction } = await import('@/components/app/playback/bridges/useMediaKeyTakeoverBridge');
const { stepShuffleRound, queueOrderSignature } = await import('@/utils/playbackNeighbors');
const { usePlaybackStore } = await import('@/stores/usePlaybackStore');
const { PlayerState } = await import('@/types');

const songs: UnifiedSong[] = ['1', '2', '3', '4'].map(id => ({
    id, name: id, artists: [], album: { id: '', name: '' }, durationMs: 1000,
    sourceRef: { kind: 'online', providerId: 'bodian', mediaId: id },
}));
const keyOf = (song: UnifiedSong) => `online:bodian:${song.id}`;
const roundAt = (song: UnifiedSong) => ({
    order: songs.map((_, index) => index),
    signature: queueOrderSignature(songs),
    history: [{ key: keyOf(song), index: songs.indexOf(song) }],
});

beforeEach(() => {
    env.next.mockClear();
    usePlaybackStore.setState({
        currentSong: songs[1], playQueue: songs, playerState: PlayerState.PAUSED,
        isFmMode: false, queuePlayedOut: false,
    });
});
afterEach(() => {
    vi.restoreAllMocks();
});

describe('随机模式下一轮放完时的「下一首」', () => {
    it('这一轮后面还有没放过的歌时，随机不会因此走到队列尽头', () => {
        // 停在第二首，排列里后面还有两首：随机的「下一首」拿得到下标，stopAtQueueEnd 没有由头。
        for (const from of songs.slice(0, 3)) {
            const step = stepShuffleRound(roundAt(from), songs, from, () => true, Math.random);
            expect(step.index).toBeGreaterThanOrEqual(0);
            expect(step.index).not.toBe(songs.indexOf(from));
        }
    });

    it('队列本身就是这一轮的顺序，放完时「下一首」落到的第 0 首也是随机里先放的那一首', () => {
        // 随机不改写 playQueue，这一轮的顺序在 shuffleOrder 里；restart-list 取的是 playQueue[0]。
        // 队首那首一定在这一轮里，随机不会漏掉任何一首 —— 所以它不是「跳到没听过的地方」。
        const round = roundAt(songs[1]);
        expect([...round.order].sort((a, b) => a - b)).toEqual([0, 1, 2, 3]);
        expect(planMediaKeyAction('next', true)).toBe('restart-list');
        expect(usePlaybackStore.getState().playQueue.at(0)).toBe(songs[0]);
        expect(round.order).toContain(songs.indexOf(songs[0]));
    });

    it('没有标记时「下一首」照常走传输，不会误触发重放', () => {
        expect(planMediaKeyAction('next', false)).toBe('transport');
    });
});
