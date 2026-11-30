// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UnifiedSong } from '@/types';
import type * as ZustandModule from 'zustand';
import type * as ExternalPlaybackModule from '@/services/onlineMusic/externalPlayback';
import type * as DbModule from '@/services/db';

// test/unit/playback/shuffleQueueSteps.test.ts
// 随机模式（第四态）下「下一首 / 上一首」按下去之后做什么，走的是控制器而不是纯函数：
// 手动切歌要有加载提示（manualQueueStep），队首按上一首要重播屏幕上这一首，与其余三种模式同一条规则。
// 钩子在没有渲染器的情况下跑：React 的钩子换成普通替身，store 是真的，会等网络或数据库的服务是桩。

const env = vi.hoisted(() => ({
    /** 外部播放路线：曲目在别的程序里响，播一首就调一次 startExternalPlayback。 */
    external: false,
    /** 这首已经在播放器那边备好：再点播放时不再走「准备外部播放」的那条等待。 */
    externalPrepared: false,
    externalStarts: vi.fn<typeof ExternalPlaybackModule.startExternalPlayback>(() => ({
        attempt: 1,
        askedAt: 0,
        started: Promise.resolve(),
        seeded: Promise.resolve(),
        waited: Promise.resolve(),
        timings: { prepareMs: 0, playMs: null, statusMs: null, lyricsMs: null, visibleMs: null, coverMs: null },
    })),
    /** 歌曲 id → 这个地址的加载要等它。 */
    audioGate: new Map<string, Promise<unknown>>(),
}));

vi.mock('react', () => ({
    useCallback: (callback: unknown) => callback,
    useMemo: (factory: () => unknown) => factory(),
    useRef: (current: unknown) => ({ current }),
    useState: (value: unknown) => [value, vi.fn()],
    useEffect: vi.fn(),
}));
vi.mock('zustand', async importOriginal => {
    const { createStore } = await import('zustand/vanilla');
    const build = (initializer: never) => {
        const api = createStore(initializer);
        return Object.assign((selector?: (state: unknown) => unknown) => (selector ? selector(api.getState()) : api.getState()), api);
    };
    return { ...await importOriginal<typeof ZustandModule>(), create: (initializer?: never) => (initializer ? build(initializer) : build) };
});
vi.mock('react-i18next', () => ({
    initReactI18next: { type: '3rdParty', init: vi.fn() },
    useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@/services/hostExtensionHooks', () => ({
    hasBeforePlayHook: () => false,
    runBeforePlayHook: async (song: unknown) => song,
    lyricsForNoLyrics: () => null,
    notifyPlaybackFailed: () => undefined,
}));
vi.mock('@/services/onlineMusic/omni', () => ({
    omni: {
        canPlaySong: () => true,
        canPlayExternally: () => env.external,
        stopsAutoAdvanceWhenExternalUnreachable: () => false,
        isExternalPlaybackPrepared: () => env.externalPrepared,
        getProviderLabel: (id: string) => id,
    },
}));
vi.mock('@/services/onlineMusic/externalPlayback', async importOriginal => ({
    ...await importOriginal<typeof ExternalPlaybackModule>(),
    startExternalPlayback: (...args: Parameters<typeof ExternalPlaybackModule.startExternalPlayback>) => env.externalStarts(...args),
    announceExternalPlayback: vi.fn(),
    isExternalRoute: () => env.external,
}));
vi.mock('@/services/onlineMusic/songAvailability', () => ({ askPlayedSong: () => null, isSongUnavailable: () => false }));
vi.mock('@/services/onlineMusic/resourceCache', () => ({
    hasCachedSongAudio: async () => null,
    getCachedSongCoverUrl: async () => null,
}));
vi.mock('@/services/prefetchService', () => ({
    getPrefetchedData: () => null,
    prefetchNearbySongs: vi.fn(),
    clearPrefetchRuntime: vi.fn(),
}));
vi.mock('@/services/automix/profileService', () => ({ clearTrackProfileRuntime: vi.fn() }));
vi.mock('@/services/db', async importOriginal => ({
    ...await importOriginal<typeof DbModule>(),
    removeFromCache: vi.fn(async () => undefined),
}));
vi.mock('@/services/onlinePlayback', () => ({
    applyOnlineAudioSourceMetadata: (song: unknown) => song,
    loadOnlineSongAudioSource: async (song: { id: string }) => {
        await env.audioGate.get(song.id);
        return { kind: 'ok', audioSrc: `https://audio.test/${song.id}` };
    },
    loadOnlineSongLyrics: vi.fn(async () => undefined),
}));
vi.mock('@/utils/onlineLyricsState', () => ({ loadOnlineLyricsState: vi.fn(async () => null) }));

const { usePlaybackQueueController } = await import('@/components/app/playback/start/usePlaybackQueueController');
const { usePlaybackRuntimeRefs } = await import('@/components/app/playback/usePlaybackRuntimeRefs');
const { usePlaybackStore } = await import('@/stores/usePlaybackStore');
const { useStatusMessageStore, dropWaitingStatusLoaders } = await import('@/stores/useStatusMessageStore');
const { useAudioSettingsStore } = await import('@/stores/useAudioSettingsStore');
const { queueOrderSignature } = await import('@/utils/playbackNeighbors');
const { resetPlaybackStore } = await import('./currentSongWatch');
const { PlayerState } = await import('@/types');

const songs: UnifiedSong[] = ['1', '2', '3'].map(id => ({
    id, name: id, artists: [], album: { id: '', name: '' }, durationMs: 1000,
    sourceRef: { kind: 'online', providerId: 'bodian', mediaId: id },
}));
const [songA, songB] = songs;
const keyOf = (song: UnifiedSong) => `online:bodian:${song.id}`;
const initialAudio = useAudioSettingsStore.getState();

beforeEach(() => {
    vi.stubGlobal('window', { setTimeout: vi.fn(() => 1), setInterval: vi.fn(() => 2), clearTimeout: vi.fn(), clearInterval: vi.fn() });
    resetPlaybackStore();
    env.external = false;
    env.externalPrepared = false;
    env.externalStarts.mockClear();
    env.audioGate.clear();
    useAudioSettingsStore.setState({ ...initialAudio, loopMode: 'shuffle' }, true);
    useStatusMessageStore.setState({ message: null });
    dropWaitingStatusLoaders();
});
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    resetPlaybackStore();
});

/** 这一轮随机的开头：排列是原顺序，历史里只有此刻这首，和真实切歌后的 store 一样。 */
const startShuffleRoundAt = (song: UnifiedSong) => {
    const index = songs.indexOf(song);
    usePlaybackStore.setState({
        currentSong: song,
        playQueue: songs,
        playerState: PlayerState.PLAYING,
        isFmMode: false,
        audioSrc: 'https://cdn.example/now.mp3',
        shuffleOrder: songs.map((_, position) => position),
        shuffleSignature: queueOrderSignature(songs),
        shuffleHistory: [{ key: keyOf(song), index }],
    });
};

function useTestController() {
    const refs = usePlaybackRuntimeRefs();
    return usePlaybackQueueController({
        localSongs: [], localLibraryCatalog: {}, isNowPlayingStageActive: false,
        setLyrics: vi.fn(), setIsLyricsLoading: vi.fn(),
        navigateToPlaybackView: vi.fn(),
        persistLastPlaybackCache: vi.fn(async () => undefined),
        restoreCachedThemeForSong: vi.fn(async () => undefined),
        interruptStagePlaybackForMainTransition: vi.fn(),
        audioRef: refs.audioRef,
        blobUrlRef: refs.blobUrlRef,
        shouldAutoPlayRef: refs.shouldAutoPlay,
        mainPlaybackSnapshotRef: { current: null },
        playbackAutoSkipCountRef: refs.playbackAutoSkipCountRef,
        pendingResumeTimeRef: refs.pendingResumeTimeRef,
        currentOnlineAudioUrlFetchedAtRef: refs.currentOnlineAudioUrlFetchedAtRef,
        lastAudioRecoverySourceRef: refs.lastAudioRecoverySourceRef,
    } as never);
}

const deferred = <T,>() => {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(done => { resolve = done; });
    return { promise, resolve };
};

/** 播放器那边的一首，什么时候真的接过去由 gate 说了算。 */
const heldExternalStart = (gate: Promise<void>) => ({
    attempt: 1,
    askedAt: 0,
    started: gate,
    seeded: gate.then(() => undefined, () => undefined),
    waited: gate,
    timings: { prepareMs: 0, playMs: null, statusMs: null, lyricsMs: null, visibleMs: null, coverMs: null },
});

describe('随机模式下手动切歌的加载提示', () => {
    // 这一首已经在播放器那边备好，playSong 不会自己再挂一个加载提示（usePlaybackQueueController:1093 的那条）。
    // 于是「正在加载」只可能来自手动切歌这件事本身，也就是 manualQueueStep。
    it('按下一首要显示正在加载', async () => {
        env.external = true;
        env.externalPrepared = true;
        startShuffleRoundAt(songA);
        const gate = deferred<void>();
        env.externalStarts.mockImplementationOnce(() => heldExternalStart(gate.promise));
        const queue = useTestController();
        void queue.handleNextTrack();

        await vi.waitFor(() => expect(useStatusMessageStore.getState().message)
            .toMatchObject({ activity: 'loading', text: 'status.loadingSong' }));
        gate.resolve();
        await vi.waitFor(() => expect(useStatusMessageStore.getState().message)
            .toMatchObject({ activity: 'success', text: 'status.loadingComplete' }));
        expect(env.externalStarts).toHaveBeenCalledWith(songB, 0, { userAction: true });
    });

    it('按上一首要显示正在加载', async () => {
        // 这一轮里已经放过 A 和 B：上一首退回 A，同样是手动切歌。
        env.external = true;
        env.externalPrepared = true;
        startShuffleRoundAt(songB);
        usePlaybackStore.setState({ shuffleHistory: [{ key: keyOf(songA), index: 0 }, { key: keyOf(songB), index: 1 }] });
        const gate = deferred<void>();
        env.externalStarts.mockImplementationOnce(() => heldExternalStart(gate.promise));
        const queue = useTestController();
        queue.handlePrevTrack();

        await vi.waitFor(() => expect(useStatusMessageStore.getState().message)
            .toMatchObject({ activity: 'loading', text: 'status.loadingSong' }));
        gate.resolve();
        await vi.waitFor(() => expect(useStatusMessageStore.getState().message)
            .toMatchObject({ activity: 'success', text: 'status.loadingComplete' }));
        expect(env.externalStarts).toHaveBeenCalledWith(songA, 0, { userAction: true });
    });
});

describe('随机模式下队首的上一首', () => {
    it('这一轮还没有更早的歌时，屏幕上这首从头重播', async () => {
        // 外面有播放器在响这首：重播请求从 0 秒开始，与非随机三态在队首的做法一样。
        env.external = true;
        startShuffleRoundAt(songA);
        const queue = useTestController();
        env.externalStarts.mockClear();
        queue.handlePrevTrack();
        await vi.waitFor(() => expect(env.externalStarts).toHaveBeenCalledTimes(1));
        expect(env.externalStarts).toHaveBeenCalledWith(songA, 0, { userAction: true });
        expect(usePlaybackStore.getState().currentSong?.id).toBe(songA.id);
    });
});
