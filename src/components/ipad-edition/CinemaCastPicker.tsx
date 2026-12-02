'use client';

import { useEffect, useRef, useState } from 'react';
import {
  GoogleCastRemoteController, prepareGoogleCastSdk, resolvePublicCastMedia,
  type GoogleCastPlaybackSnapshot,
} from '@/core/cinema/cast/google-cast';
import {
  createVerifiedDlnaBridge, type DlnaBridgeClient, type DlnaDevice,
  type DlnaTransportState, type DlnaAction,
} from '@/core/cinema/cast/dlna-bridge';

type RemoteVideo = HTMLVideoElement & {
  webkitShowPlaybackTargetPicker?: () => void;
  remote?: { prompt?: () => Promise<void>; state?: string };
};
interface CinemaCastPickerProps {
  getVideo(): HTMLVideoElement | null;
  mediaUrl: string;
  open: boolean;
  onOpenChange(open: boolean): void;
}

/**
 * Stage 09 Universal Cast. The sole iPad Cast button opens real protocol
 * choices: system AirPlay, optional Google Cast and authenticated DLNA.
 * Devices are never fabricated; source URLs must pass the public media gate.
 */
export function CinemaCastPicker({ getVideo, mediaUrl, open, onOpenChange }: CinemaCastPickerProps) {
  const [ready, setReady] = useState(false);
  const [connected, setConnected] = useState(false);
  const [googleSubscriptionEpoch, setGoogleSubscriptionEpoch] = useState(0);
  const [receiver, setReceiver] = useState<GoogleCastPlaybackSnapshot | null>(null);
  const [dlnaDevices, setDlnaDevices] = useState<DlnaDevice[]>([]);
  const [dlnaAccess, setDlnaAccess] = useState('');
  const [dlnaState, setDlnaState] = useState<DlnaTransportState | null>(null);
  const [dlnaDeviceId, setDlnaDeviceId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const google = useRef<GoogleCastRemoteController | null>(null);
  const bridge = useRef<DlnaBridgeClient | null>(null);
  const selectedDlna = useRef<string | null>(null);
  const activeUrl = useRef(mediaUrl);
  const lifecycleEpoch = useRef(0);
  const dlnaDiscoveryAbort = useRef<AbortController | null>(null);
  const dlnaLoadAbort = useRef<AbortController | null>(null);
  const googleBoundUrl = useRef<string | null>(null);
  const getVideoRef = useRef(getVideo);
  getVideoRef.current = getVideo;
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;

  useEffect(() => () => {
    lifecycleEpoch.current++;
    dlnaDiscoveryAbort.current?.abort();
    dlnaLoadAbort.current?.abort();
  }, []);

  useEffect(() => {
    const current = google.current;
    if (!current) return;
    let wasInterrupted = false;
    // Keep the listener attached while the receiver is temporarily offline.
    // Unsubscribing on connected=false would lose the recovery notification.
    return current.subscribe(snapshot => {
      setReceiver(snapshot);
      setConnected(snapshot.connected);
      if (!snapshot.connected) {
        wasInterrupted = true;
        setNotice('Google Cast 连接暂时中断；等待 SDK 恢复现有会话，不重发片源。');
      } else if (wasInterrupted) {
        wasInterrupted = false;
        setNotice('Google Cast 已恢复同一电视会话，无需重新投送视频。');
      }
      if (snapshot.playingConfirmed && googleBoundUrl.current === activeUrl.current)
        getVideoRef.current()?.pause();
    });
  }, [googleSubscriptionEpoch]);

  useEffect(() => {
    if (!dlnaState?.connected || !selectedDlna.current || !bridge.current) return;
    let disposed = false;
    let checking = false;
    let consecutiveErrors = 0;
    const tick = async () => {
      if (checking || !bridge.current || !selectedDlna.current) return;
      checking = true;
      const device = selectedDlna.current;
      try {
        const status = await bridge.current.status(device);
        if (disposed || selectedDlna.current !== device) return;
        consecutiveErrors = 0;
        setDlnaState(status.connected ? status : null);
        if (!status.connected) {
          setNotice('DLNA 设备已断开，可重新选择电视。');
          selectedDlna.current = null;
        } else if (status.playing) {
          // Do not interrupt local playback until the TV reports PLAYING.
          getVideoRef.current()?.pause();
        }
      } catch {
        if (!disposed && selectedDlna.current === device) {
          consecutiveErrors++;
          if (consecutiveErrors >= 3) {
            setDlnaState(null);
            selectedDlna.current = null;
            setNotice('DLNA 连续三次无法恢复连接，请手动重新选择电视。');
          } else {
            setNotice('DLNA 状态暂时中断，正在自动重试接收端状态；不会重复传送片源。');
          }
        }
      } finally { checking = false; }
    };
    const timer = window.setInterval(() => { void tick(); }, 4000);
    return () => { disposed = true; window.clearInterval(timer); };
  }, [dlnaState?.connected]);

  useEffect(() => {
    if (activeUrl.current === mediaUrl) return;
    activeUrl.current = mediaUrl;
    lifecycleEpoch.current++;
    googleBoundUrl.current = null;
    dlnaDiscoveryAbort.current?.abort();
    dlnaLoadAbort.current?.abort();
    // Never broadcast a new episode to the old TV without user permission.
    google.current?.disconnect();
    google.current = null;
    setGoogleSubscriptionEpoch(value => value + 1);
    const deviceId = selectedDlna.current;
    if (deviceId) void bridge.current?.control(deviceId, 'disconnect').catch(() => {});
    selectedDlna.current = null;
    setConnected(false);
    setReceiver(null);
    setDlnaState(null);
    setDlnaDeviceId(null);
    setDlnaDevices([]);
    setBusy(false);
    onOpenChangeRef.current(false);
    setNotice('');
  }, [mediaUrl]);

  const nativeAirPlay = () => {
    const video = getVideo() as RemoteVideo | null;
    if (!video) { setNotice('视频尚未准备好'); return; }
    try {
      if (typeof video.webkitShowPlaybackTargetPicker === 'function') {
        video.webkitShowPlaybackTargetPicker();
      } else if (typeof video.remote?.prompt === 'function') {
        void video.remote.prompt().catch(() => setNotice('未能打开系统设备选择器'));
      } else {
        setNotice('当前浏览器没有可用的系统投屏选择器');
      }
    } catch { setNotice('未能打开系统 AirPlay 设备选择器'); }
  };
  const prepareGoogle = async () => {
    if (busy) return;
    setBusy(true);
    const startingUrl = activeUrl.current;
    const startingEpoch = lifecycleEpoch.current;
    try {
      await prepareGoogleCastSdk();
      if (startingUrl !== activeUrl.current || startingEpoch !== lifecycleEpoch.current) return;
      setReady(true);
      const media = resolvePublicCastMedia(startingUrl);
      const existing = google.current ?? new GoogleCastRemoteController();
      if (media && existing.tryAttachSameSource(media)) {
        google.current = existing;
        googleBoundUrl.current = startingUrl;
        setGoogleSubscriptionEpoch(value => value + 1);
        setReceiver(existing.snapshot);
        setConnected(existing.connected);
        setNotice('已重新接入电视当前播放的同一片源，未重新发送媒体。');
      } else {
        setNotice('Google Cast 已准备，请选择电视。');
      }
    } catch {
      if (startingEpoch === lifecycleEpoch.current)
        setNotice('此浏览器不可用 Google Cast，iPad 可使用系统 AirPlay。');
    } finally {
      if (startingEpoch === lifecycleEpoch.current) setBusy(false);
    }
  };
  const connectGoogle = async () => {
    if (!ready || busy) return;
    const media = resolvePublicCastMedia(mediaUrl);
    if (!media) {
      setNotice('当前资源不是电视可直接访问的公开媒体，不能传输私有地址或凭据。');
      return;
    }
    setBusy(true);
    const startingUrl = mediaUrl;
    const startingEpoch = lifecycleEpoch.current;
    try {
      const video = getVideo();
      const next = google.current ?? new GoogleCastRemoteController();
      await next.connectAndLoad(media, video?.currentTime ?? 0, video?.paused ?? false,
        () => startingUrl === activeUrl.current && startingEpoch === lifecycleEpoch.current);
      if (!next.connected || startingUrl !== activeUrl.current || startingEpoch !== lifecycleEpoch.current) {
        next.disconnect();
        throw Error('Cast session ended or source changed');
      }
      google.current = next;
      googleBoundUrl.current = startingUrl;
      setGoogleSubscriptionEpoch(value => value + 1);
      if (selectedDlna.current) {
        void bridge.current?.control(selectedDlna.current, 'disconnect').catch(() => {});
        selectedDlna.current = null;
        setDlnaState(null);
      }
      setReceiver(next.snapshot);
      setConnected(true);
      setNotice('Google Cast 已接收媒体；电视确认开始播放后再暂停 iPad。');
      if (next.snapshot.playingConfirmed) video?.pause();
    } catch {
      if (startingEpoch === lifecycleEpoch.current) {
        setConnected(false);
        setReceiver(null);
        setNotice('Google Cast 连接或载入失败，请检查电视和媒体格式。');
      }
    } finally {
      if (startingEpoch === lifecycleEpoch.current) setBusy(false);
    }
  };
  const googleCommand = (action: () => boolean) => {
    if (!google.current?.connected) {
      setConnected(false);
      setNotice('Google Cast 会话已结束');
      return;
    }
    try {
      setNotice(action() ? '指令已发送，等待电视状态反馈。' : '当前接收端不支持此操作。');
    } catch { setNotice('远程控制失败'); }
  };
  const disconnectGoogle = () => {
    const position = google.current?.position;
    google.current?.disconnect();
    if (typeof position === 'number' && Number.isFinite(position) && position > 0) {
      const video = getVideo();
      if (video && (Number.isNaN(video.duration) || !Number.isFinite(video.duration) || position <= video.duration)) {
        try { video.currentTime = position; } catch { /* media may no longer be seekable */ }
      }
    }
    googleBoundUrl.current = null;
    setConnected(false);
    setReceiver(null);
    setNotice('Google Cast 已断开，已尝试保留本机播放位置。');
  };
  const discoverDlna = async () => {
    if (busy) return;
    if (dlnaAccess.length < 32) {
      setNotice('请先输入管理员授权的 DLNA 本次会话访问口令。');
      return;
    }
    const config = {
      verified: true,
      origin: window.location.origin,
      endpoint: window.location.origin + '/api/cinema/dlna',
      accessToken: dlnaAccess,
    };
    const candidate = createVerifiedDlnaBridge(config);
    if (!candidate) {
      setNotice('DLNA 需要独立授权的同源 HTTPS 桥接。当前环境不具备。');
      return;
    }
    setBusy(true);
    setDlnaDevices([]);
    dlnaDiscoveryAbort.current?.abort();
    const abort = new AbortController();
    dlnaDiscoveryAbort.current = abort;
    const startingEpoch = lifecycleEpoch.current;
    try {
      const discovered = await candidate.discover(abort.signal);
      if (abort.signal.aborted || startingEpoch !== lifecycleEpoch.current) return;
      bridge.current = candidate;
      setDlnaDevices(discovered);
      setNotice(discovered.length ? '已发现真实 DLNA 设备，请选择电视。' :
        '桥接已响应，但未发现可用的 DLNA 电视。');
    } catch {
      if (!abort.signal.aborted && startingEpoch === lifecycleEpoch.current)
        setNotice('DLNA 桥接未配置、不可访问或设备发现失败；不会显示虚假设备。');
    } finally {
      if (dlnaDiscoveryAbort.current === abort) dlnaDiscoveryAbort.current = null;
      if (startingEpoch === lifecycleEpoch.current) setBusy(false);
    }
  };
  const connectDlna = async (device: DlnaDevice) => {
    if (busy || !bridge.current) return;
    const media = resolvePublicCastMedia(mediaUrl);
    if (!media) {
      setNotice('当前媒体不能安全地发送到 DLNA 电视。');
      return;
    }
    const startingUrl = mediaUrl;
    const startingEpoch = lifecycleEpoch.current;
    setBusy(true);
    const abort = new AbortController();
    dlnaLoadAbort.current = abort;
    try {
      const video = getVideo();
      const state = await bridge.current.load(device.id, media,
        Math.max(0, video?.currentTime ?? 0), !video?.paused, abort.signal);
      if (!state.connected || state.deviceId !== device.id || startingUrl !== activeUrl.current ||
        startingEpoch !== lifecycleEpoch.current || abort.signal.aborted) {
        if (state.connected) void bridge.current.control(device.id, 'disconnect').catch(() => {});
        throw Error('No verified remote state');
      }
      if (google.current?.connected) google.current.disconnect();
      googleBoundUrl.current = null;
      setConnected(false);
      setReceiver(null);
      selectedDlna.current = device.id;
      setDlnaDeviceId(device.id);
      setDlnaState(state);
      if (state.playing) video?.pause();
      setNotice('已连接 DLNA 电视。只有接收端报告播放后才会暂停本机媒体。');
    } catch {
      if (!abort.signal.aborted && startingEpoch === lifecycleEpoch.current) {
        setDlnaState(null);
        setNotice('DLNA 加载失败，电视可能不支持当前媒体格式或 UPnP 命令。');
      }
    } finally {
      if (dlnaLoadAbort.current === abort) dlnaLoadAbort.current = null;
      if (startingEpoch === lifecycleEpoch.current) setBusy(false);
    }
  };
  const dlnaCommand = async (action: DlnaAction, value?: number) => {
    const selected = selectedDlna.current;
    const current = bridge.current;
    if (!selected || !current || busy) return;
    setBusy(true);
    const resumePosition = action === 'disconnect' ? dlnaState?.position : null;
    const startingEpoch = lifecycleEpoch.current;
    try {
      const status = await current.control(selected, action, value);
      if (startingEpoch !== lifecycleEpoch.current || selectedDlna.current !== selected) return;
      if (status.connected) setDlnaState(status);
      else {
        setDlnaState(null); selectedDlna.current = null;
        if (resumePosition !== null && resumePosition !== undefined && Number.isFinite(resumePosition) && resumePosition >= 0) {
          const video = getVideoRef.current();
          if (video && (!Number.isFinite(video.duration) || resumePosition <= video.duration)) {
            try { video.currentTime = resumePosition; } catch { /* native stream may refuse seek */ }
          }
        }
      }
      setNotice('DLNA 电视已返回远程命令状态。');
    } catch {
      if (startingEpoch === lifecycleEpoch.current && selectedDlna.current === selected) {
        setDlnaState(null);
        selectedDlna.current = null;
        setNotice('DLNA 设备未确认操作，已退出远程控制状态。');
      }
    } finally {
      if (startingEpoch === lifecycleEpoch.current) setBusy(false);
    }
  };
  const disconnectedDlna = dlnaDeviceId && !dlnaState?.connected;
  const deviceLabel = dlnaDevices.find(d => d.id === dlnaDeviceId)?.name;
  const video = getVideo() as RemoteVideo | null;
  const nativeAvailable = typeof video?.webkitShowPlaybackTargetPicker === 'function' ||
    typeof video?.remote?.prompt === 'function';

  return <div className="cinema-v10-cast-wrap">
    <button type="button" data-friday-material="cinema"
      className="cinema-glass-control cinema-connect" aria-label="投屏"
      title="AirPlay / Google Cast / DLNA" aria-expanded={open}
      onClick={() => onOpenChange(!open)}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h18v12h-5M8 16H3V4M8 20l4-5 4 5z" /></svg>
    </button>
    {open && <button type="button" className="cinema-v10-cast-dismiss" aria-label="关闭投屏设备选择" onClick={() => onOpenChange(false)} />}
    {open && <div className="cinema-v10-cast-panel" role="group" aria-label="选择投屏方式">
      <div className="cinema-v10-cast-heading">
        <strong>{connected ? receiver?.deviceName || 'Google Cast 设备' :
          dlnaState?.connected ? deviceLabel || 'DLNA 电视' : '选择设备'}</strong>
        <button type="button" aria-label="关闭投屏面板" onClick={() => onOpenChange(false)}>×</button>
      </div>
      {connected && google.current?.connected ? <>
        <p>Google Cast · 设备已连接</p>
        <p role="status" aria-live="polite">电视状态：{receiver?.paused ? '已暂停' : '播放中'}
          {receiver ? ' · ' + Math.floor(receiver.position) + ' 秒' : ''}</p>
        <div className="cinema-v10-cast-remote">
          <button type="button" onClick={() => googleCommand(() => google.current!.toggle())}>播放 / 暂停</button>
          <button type="button" onClick={() => googleCommand(() => google.current!.seek(Math.max(0, google.current!.position - 10)))}>后退 10 秒</button>
          <button type="button" onClick={() => googleCommand(() => google.current!.seek(google.current!.position + 10))}>前进 10 秒</button>
          <button type="button" onClick={() => googleCommand(() => google.current!.setVolume(google.current!.volume - 0.1))}>音量 −</button>
          <button type="button" onClick={() => googleCommand(() => google.current!.setVolume(google.current!.volume + 0.1))}>音量 +</button>
          <button type="button" onClick={disconnectGoogle}>断开连接</button>
        </div>
      </> : dlnaState?.connected ? <>
        <p>DLNA/UPnP · 电视已确认会话</p>
        <p role="status" aria-live="polite">{dlnaState.playing ? '播放中' : '暂停或缓冲中'}
          {dlnaState.position !== null ? ' · ' + Math.floor(dlnaState.position) + ' 秒' : ''}</p>
        <div className="cinema-v10-cast-remote">
          <button type="button" disabled={busy} onClick={() => void dlnaCommand(dlnaState.playing ? 'pause' : 'play')}>播放 / 暂停</button>
          <button type="button" disabled={busy} onClick={() => void dlnaCommand('seek', Math.max(0, (dlnaState.position ?? 0) - 10))}>后退 10 秒</button>
          <button type="button" disabled={busy} onClick={() => void dlnaCommand('seek', (dlnaState.position ?? 0) + 10)}>前进 10 秒</button>
          <button type="button" disabled={busy || dlnaState.volume === null} onClick={() => void dlnaCommand('volume', Math.max(0, (dlnaState.volume ?? 0) - 0.1))}>音量 −</button>
          <button type="button" disabled={busy || dlnaState.volume === null} onClick={() => void dlnaCommand('volume', Math.min(1, (dlnaState.volume ?? 0) + 0.1))}>音量 +</button>
          <button type="button" disabled={busy} onClick={() => void dlnaCommand('disconnect')}>断开连接</button>
        </div>
      </> : <>
        {nativeAvailable && <button type="button" disabled={busy} onClick={nativeAirPlay}>AirPlay / 系统投屏</button>}
        {!ready ? <button type="button" disabled={busy} onClick={() => void prepareGoogle()}>
          {busy ? '正在准备…' : '启用 Google Cast'}
        </button> : <button type="button" disabled={busy} onClick={() => void connectGoogle()}>
          {busy ? '正在连接…' : '选择 Google Cast 电视'}
        </button>}
        <input type="password" aria-label="DLNA 访问口令"
          autoComplete="off" maxLength={256} value={dlnaAccess}
          onChange={event => setDlnaAccess(event.target.value)}
          placeholder="DLNA 授权口令（仅本次会话）" />
        <button type="button" disabled={busy || dlnaAccess.length < 32} onClick={() => void discoverDlna()}>
          {busy ? '正在发现…' : '验证并发现 DLNA 电视'}
        </button>
        {dlnaDevices.map(device => <button type="button" disabled={busy}
          key={device.id} onClick={() => void connectDlna(device)}>
          {device.name}{device.manufacturer ? ' · ' + device.manufacturer : ''}
        </button>)}
        {disconnectedDlna && <p>DLNA 连接已中断，请手动重新选择设备；不会自动传送新片源。</p>}
        <p>DLNA 仅在已配置且认证成功的局域网桥接上发现设备；网页不执行 SSDP。</p>
      </>}
      {notice && <p role="status">{notice}</p>}
    </div>}
  </div>;
}
