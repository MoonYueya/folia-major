// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// 私人 FM（#1225）：单曲循环照常有效，列表循环和随机没有可绕回的队首/队列，显示为不循环。
// 所以循环按钮在 FM 里不能是禁用的 —— 禁用它，「单曲循环仍有效」这一半也就按不到了。
// 这里在 jsdom 里把播放页的面板画出来，读控制标签页这一层收到的 props：按钮禁不禁用、给的是哪个模式。
// 面板的外壳（位置、测量、动效）与标签页的内容换成只把子节点画出来的替身，外面那一层照旧是真的。

const dom = vi.hoisted(() => ({ controls: [] as Record<string, unknown>[] }));

vi.mock('@/components/panelTab/shell/PanelShell', () => ({
    default: ({ children }: { children?: React.ReactNode }) => React.createElement(React.Fragment, null, children),
}));
vi.mock('@/components/panelTab/shell/SongHeader', () => ({
    default: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
}));
vi.mock('@/components/panelTab/shell/SongActions', () => ({ default: () => null }));
vi.mock('@/components/panelTab/shell/SongCredits', () => ({ default: () => null }));
vi.mock('@/components/panelTab/shell/TabDock', () => ({ default: () => null }));
vi.mock('@/components/panelTab/shell/PanelHandle', () => ({ default: () => null }));
vi.mock('@/components/panelTab/ControlsTab', () => ({
    default: (props: Record<string, unknown>) => {
        dom.controls.push(props);
        return null;
    },
}));
vi.mock('react-i18next', () => ({
    initReactI18next: { type: '3rdParty', init: vi.fn() },
    useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@/mods/folium/registries/playerPanelTabs', () => ({
    FOLIUM_PANEL_TAB_PREFIX: 'folium:',
    FoliumPanelTabBody: () => null,
    useFoliumPanelTabs: () => [],
}));
vi.mock('@/hooks/usePlayerPanelTabShortcut', () => ({ usePlayerPanelTabShortcut: () => undefined }));
vi.mock('@/stores/useAppViewStore', () => ({ useAppViewStore: () => 'controls' }));
vi.mock('@/components/app/playing-song-locator/playingSongLocator', () => ({ locatePlayingSong: () => undefined }));
vi.mock('@/stores/useScratchpadStore', () => ({ openScratchpadQueueCanvas: () => undefined }));
vi.mock('@/services/onlineMusic/songAvailability', () => ({ askPlayedSong: () => null, isSongUnavailable: () => false }));

const { default: UnifiedPanel } = await import('@/components/UnifiedPanel');
const { nextLoopMode, shownLoopMode } = await import('@/utils/loopMode');
const { PlayerState } = await import('@/types');

const panelProps = (overrides: Record<string, unknown> = {}) => ({
    playback: {
        isOpen: true, onTabChange: vi.fn(), onToggle: vi.fn(), onNavigateHome: vi.fn(), onNavigateHomeDirect: vi.fn(),
        coverUrl: null, currentSong: null, onAlbumSelect: vi.fn(), onSelectArtist: vi.fn(),
        loopMode: 'off', onToggleLoop: vi.fn(), onLike: vi.fn(), isLiked: false,
        onGenerateAITheme: vi.fn(), isGeneratingTheme: false, hasLyrics: true, canGenerateAITheme: true,
        theme: { name: 'x' }, onThemeChange: vi.fn(), onBgModeChange: vi.fn(), hasCustomTheme: false,
        themeSourceModel: {}, defaultTheme: { name: 'x' }, daylightTheme: { name: 'x' },
        visualizerMode: 'classic', onVisualizerModeChange: vi.fn(),
        onMatchOnline: vi.fn(), onUpdateLocalLyrics: vi.fn(), onChangeLyricsSource: vi.fn(),
        onlineLyricsState: null, onImportOnlineLyrics: vi.fn(), onChangeOnlineLyricsSource: vi.fn(),
        onMatchOnlineLyrics: vi.fn(), onClearOnlineLyricsState: vi.fn(),
        lyricTimelineOffsetMs: 0, onLyricTimelineOffsetChange: vi.fn(),
        replayGainMode: 'off', onChangeReplayGainMode: vi.fn(),
        isFmMode: false, fmModeLabel: 'radio', onFmTrash: vi.fn(), onNextTrack: vi.fn(), onPrevTrack: vi.fn(),
        playerState: PlayerState.PLAYING, onTogglePlay: vi.fn(),
        volume: 1, isMuted: false, onVolumePreview: vi.fn(), onVolumeChange: vi.fn(), onToggleMute: vi.fn(),
        showOpenPanelCloseButton: true, transparentPlayerBackground: false, onToggleTransparentPlayerBackground: vi.fn(),
        ...overrides,
    },
    queue: {
        playQueue: [], onPlaySong: vi.fn(), queueScrollRef: { current: null },
        onShuffle: vi.fn(), onRemoveSong: vi.fn(), onMoveSongToEnd: vi.fn(), onMoveSongToNext: vi.fn(),
    },
    library: {
        onSaveCurrentQueueAsPlaylist: vi.fn(async () => undefined),
        onOpenCurrentLocalAlbum: vi.fn(), onOpenCurrentLocalArtist: vi.fn(),
        onOpenCurrentNavidromeAlbum: vi.fn(), onOpenCurrentNavidromeArtist: vi.fn(),
        onCopySongInfoSuccess: vi.fn(),
    },
    account: {
        accountController: {}, audioQuality: 'high', onAudioQualityChange: vi.fn(),
        onSyncData: vi.fn(), isSyncing: false, useCoverColorBg: false, onToggleCoverColorBg: vi.fn(),
        isDaylight: false, onToggleDaylight: vi.fn(),
    },
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;

/** 画出面板，交回控制标签页这一层收到的 props。 */
const renderPanel = (overrides: Record<string, unknown> = {}) => {
    dom.controls.length = 0;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
        root?.render(React.createElement(UnifiedPanel, panelProps(overrides) as never));
    });
    expect(dom.controls).toHaveLength(1);
    return dom.controls[0];
};

beforeEach(() => {
    dom.controls.length = 0;
});
afterEach(() => {
    act(() => root?.unmount());
    root = null;
    container?.remove();
    container = null;
    vi.restoreAllMocks();
});

describe('循环按钮在私人 FM 里的样子', () => {
    it('私人 FM 里不禁用', () => {
        expect(renderPanel({ isFmMode: true }).loopToggleDisabled).toBe(false);
    });

    it('舞台上下文照旧禁用，FM 不改变这一条', () => {
        expect(renderPanel({ playbackControlsDisabled: true }).loopToggleDisabled).toBe(true);
        expect(renderPanel({ playbackControlsDisabled: true, isFmMode: true }).loopToggleDisabled).toBe(true);
    });

    it('按下去只在 FM 允许的模式之间轮转，按钮本身照旧是可按的那一个', () => {
        // 面板拿到的模式是 App 先用 shownLoopMode 收窄过的（App.tsx 的 effectiveLoopMode）；
        // 轮转由 nextLoopMode 按同一个 isFmMode 回答。两边都落在 FM 允许的模式里，按钮才是可用的那个意思。
        for (const stored of ['off', 'all', 'shuffle', 'one'] as const) {
            const shown = shownLoopMode(stored, true);
            const next = nextLoopMode(shown, true);
            expect(next).toBe(shown === 'off' ? 'one' : 'off');
            expect(['all', 'shuffle']).not.toContain(next);
            expect(renderPanel({ isFmMode: true, loopMode: shown }).loopToggleDisabled).toBe(false);
        }
    });
});
