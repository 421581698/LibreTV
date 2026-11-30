'use client';

import { useEffect, useRef, useState } from 'react';
import { GoogleCastRemoteController, prepareGoogleCastSdk, resolvePublicCastMedia, type GoogleCastPlaybackSnapshot } from '@/core/cinema/cast/google-cast';

type RemoteVideo = HTMLVideoElement & {
  webkitShowPlaybackTargetPicker?: () => void;
  remote?: { prompt?: () => Promise<void>; state?: string };
};

interface CinemaCastPickerProps {
  getVideo(): HTMLVideoElement | null;
  mediaUrl: string;
}

/** One iPad-only Cast icon. Real Apple picker wins, no synthetic device list. */
export function CinemaCastPicker({ getVideo, mediaUrl }: CinemaCastPickerProps) {
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const [connected, setConnected] = useState(false);
  const [receiver, setReceiver] = useState<GoogleCastPlaybackSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const controller = useRef<GoogleCastRemoteController | null>(null);
  const activeUrl = useRef(mediaUrl);
  useEffect(() => {
    const current = controller.current;
    if (!current) return;
    return current.subscribe(snapshot => {
      setReceiver(snapshot);
      setConnected(snapshot.connected);
      if (!snapshot.connected) setNotice('电视连接已断开，可以重新选择设备。');
    });
  }, [connected]);
  useEffect(() => {
    if (activeUrl.current !== mediaUrl) {
      activeUrl.current = mediaUrl;
      // Stop displaying an obsolete episode on TV. Never silently send
      // the newly selected source or a privileged/expired media URL.
      if (controller.current?.connected) controller.current.disconnect();
      setConnected(false);
      setReceiver(null);
      setNotice('');
      setOpen(false);
    }
  }, [mediaUrl]);
  const cast = () => {
    const video = getVideo() as RemoteVideo | null;
    if (!video) { setNotice('当前视频尚未准备好'); setOpen(true); return; }
    if (typeof video.webkitShowPlaybackTargetPicker === 'function') {
      // Apple's system route picker retains media controls and compatibility.
      try { video.webkitShowPlaybackTargetPicker(); }
      catch { setNotice('当前无法打开系统 AirPlay 设备选择器'); setOpen(true); }
      return;
    }
    setOpen(value => !value);
  };
  const prepare = async () => {
    setBusy(true);
    try { await prepareGoogleCastSdk(); setReady(true); setNotice('Google Cast 已准备。请点击“选择电视”继续。'); }
    catch { setNotice('浏览器不支持 Google Cast，或 SDK 无法加载。可使用系统远程播放。'); }
    finally { setBusy(false); }
  };
  const connect = async () => {
    if (!ready || busy) return;
    const directMedia = resolvePublicCastMedia(mediaUrl);
    if (!directMedia) {
      setNotice('该资源不是可供电视直接访问的公开媒体地址，已阻止发送凭据或私有链接。');
      return;
    }
    setBusy(true);
    try {
      const video = getVideo();
      const next = controller.current ?? new GoogleCastRemoteController();
      await next.connectAndLoad(directMedia, video?.currentTime ?? 0, video?.paused ?? false);
      if (!next.connected) throw new Error('No confirmed Cast session');
      controller.current = next;
      setReceiver(next.snapshot);
      setConnected(true);
      setNotice('电视已接收媒体。可从这里控制播放。');
      // The TV now independently buffers; never pause the phone video before
      // a receiver has actually accepted and loaded the media.
      video?.pause();
    } catch {
      setConnected(false);
      setReceiver(null);
      setNotice('连接或传输失败。请确认电视支持 Google Cast 与当前媒体格式。');
    } finally {
      setBusy(false);
    }
  };
  const command = (action: () => boolean) => {
    if (!controller.current?.connected) { setConnected(false); setNotice('投屏会话已经断开'); return; }
    try {
      if (!action()) setNotice('当前设备不支持此操作');
      else setNotice('指令已发送至已连接的电视');
    } catch { setNotice('远程控制失败'); }
  };
  const disconnect = () => {
    controller.current?.disconnect();
    setConnected(false);
    setReceiver(null);
    setNotice('已结束电视投屏。手机播放可手动继续。');
  };
  const video = getVideo() as RemoteVideo | null;
  const hasNativeRemote = typeof video?.remote?.prompt === 'function';
  const trueDeviceName = connected ? controller.current?.deviceName : null;

  return <div className="cinema-v10-cast-wrap">
    <button type="button" data-friday-material="cinema"
      className="cinema-glass-control cinema-connect"
      aria-label="投屏" title="AirPlay / Google Cast"
      aria-expanded={open} onClick={cast}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h18v12h-5M8 16H3V4M8 20l4-5 4 5z" /></svg>
    </button>
    {open && <div className="cinema-v10-cast-panel" role="group" aria-label="选择投屏方式">
      <div className="cinema-v10-cast-heading">
        <strong>{connected && controller.current?.connected ? (trueDeviceName || '已连接的 Google Cast 设备') : '选择设备'}</strong>
        <button type="button" aria-label="关闭投屏面板" onClick={() => setOpen(false)}>×</button>
      </div>
      {connected && controller.current?.connected ? <>
        <p>Google Cast · 设备已连接</p>
        <p role="status" aria-live="polite">电视状态：{receiver?.paused ? '已暂停' : '播放中'}{receiver ? ` · ${Math.floor(receiver.position)} 秒` : ''}</p>
        <div className="cinema-v10-cast-remote">
          <button type="button" onClick={() => command(() => controller.current!.toggle())}>播放 / 暂停</button>
          <button type="button" onClick={() => command(() => controller.current!.seek(Math.max(0, controller.current!.position - 10)))}>后退 10 秒</button>
          <button type="button" onClick={() => command(() => controller.current!.seek(controller.current!.position + 10))}>前进 10 秒</button>
          <button type="button" onClick={() => command(() => controller.current!.setVolume(controller.current!.volume - 0.1))}>音量 −</button>
          <button type="button" onClick={() => command(() => controller.current!.setVolume(controller.current!.volume + 0.1))}>音量 +</button>
          <button type="button" onClick={disconnect}>断开连接</button>
        </div>
      </> : <>
        {hasNativeRemote && <button type="button" disabled={busy} onClick={() => {
          const remote = (getVideo() as RemoteVideo | null)?.remote;
          if (!remote?.prompt) return;
          void remote.prompt().catch(() => setNotice('未能打开系统远程播放选择器'));
        }}>系统远程播放</button>}
        {!ready ? <button type="button" disabled={busy} onClick={() => void prepare()}>
          {busy ? '正在准备…' : '启用 Google Cast'}
        </button> : <button type="button" disabled={busy} onClick={() => void connect()}>
          {busy ? '正在连接…' : '选择电视并投屏'}
        </button>}
        <p>只显示浏览器实际支持的方式。DLNA 需经过验证的局域网桥接，不在网页内伪造设备。</p>
      </>}
      {notice && <p role="status">{notice}</p>}
    </div>}
  </div>;
}
