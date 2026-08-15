import { useEffect, useRef, useState } from 'react';

import { buildCallSignal, parseIncomingCallSignal } from './callProtocol';

const CALL_TIMEOUT_MS = 30_000;
const EMPTY_CALL = Object.freeze({
  status: 'idle',
  callId: '',
  peer: '',
  direction: null,
});

function stopStream(stream) {
  stream?.getTracks().forEach((track) => track.stop());
}

function getMediaErrorMessage(error) {
  if (error?.name === 'NotAllowedError') {
    return 'Нет доступа к микрофону. Разрешите его в настройках браузера.';
  }
  if (error?.name === 'NotFoundError') {
    return 'Микрофон не найден.';
  }
  if (error?.name === 'NotReadableError') {
    return 'Микрофон занят другим приложением.';
  }
  if (error?.message === 'Сигнал вызова не отправлен.') {
    return 'Не удалось отправить запрос на аудиовызов.';
  }
  if (error?.message === 'Сигнал ответа не отправлен.') {
    return 'Не удалось подтвердить аудиовызов.';
  }
  if (error?.message === 'Аудиовызовы не поддерживаются этим браузером.') {
    return error.message;
  }
  return 'Не удалось подготовить аудиовызов.';
}

export function useAudioCall({
  sendSignal,
  notify,
  onCallStarted,
  onCallEnded,
}) {
  const [call, setCall] = useState(EMPTY_CALL);
  const [remoteStream, setRemoteStream] = useState(null);
  const callRef = useRef(EMPTY_CALL);
  const peerConnectionRef = useRef(null);
  const localStreamRef = useRef(null);
  const pendingOfferRef = useRef(null);
  const pendingCandidatesRef = useRef([]);
  const callTimeoutRef = useRef(null);
  const sendSignalRef = useRef(sendSignal);
  const notifyRef = useRef(notify);
  const onCallStartedRef = useRef(onCallStarted);
  const onCallEndedRef = useRef(onCallEnded);
  const callStartedAtRef = useRef(null);
  const callLoggedRef = useRef(false);

  useEffect(() => {
    sendSignalRef.current = sendSignal;
    notifyRef.current = notify;
    onCallStartedRef.current = onCallStarted;
    onCallEndedRef.current = onCallEnded;
  }, [notify, onCallEnded, onCallStarted, sendSignal]);

  const setCallState = (nextCall) => {
    callRef.current = nextCall;
    setCall(nextCall);
  };

  const clearCallTimeout = () => {
    if (callTimeoutRef.current) {
      window.clearTimeout(callTimeoutRef.current);
      callTimeoutRef.current = null;
    }
  };

  const resetCallLog = () => {
    callStartedAtRef.current = null;
    callLoggedRef.current = false;
  };

  const recordCallStarted = (currentCall) => {
    if (currentCall.direction !== 'outgoing' || callLoggedRef.current) return;
    callStartedAtRef.current = Date.now();
    callLoggedRef.current = true;
    onCallStartedRef.current?.({
      callId: currentCall.callId,
      peer: currentCall.peer,
    });
  };

  const recordCallEnded = (currentCall) => {
    if (!callLoggedRef.current || callStartedAtRef.current === null) {
      resetCallLog();
      return;
    }

    const durationSeconds = Math.max(
      0,
      Math.round((Date.now() - callStartedAtRef.current) / 1000),
    );
    callStartedAtRef.current = null;
    callLoggedRef.current = false;
    onCallEndedRef.current?.({
      callId: currentCall.callId,
      peer: currentCall.peer,
      durationSeconds,
    });
  };

  const resetAudioCall = () => {
    recordCallEnded(callRef.current);
    clearCallTimeout();
    pendingOfferRef.current = null;
    pendingCandidatesRef.current = [];

    const peerConnection = peerConnectionRef.current;
    peerConnectionRef.current = null;
    if (peerConnection) {
      peerConnection.onicecandidate = null;
      peerConnection.ontrack = null;
      peerConnection.onconnectionstatechange = null;
      peerConnection.close();
    }

    stopStream(localStreamRef.current);
    localStreamRef.current = null;
    setRemoteStream(null);
    setCallState(EMPTY_CALL);
  };

  const sendCallEnd = (callToEnd, reason) => {
    if (!callToEnd.callId || !callToEnd.peer) return false;
    const packet = buildCallSignal({
      type: 'call_end',
      callId: callToEnd.callId,
      to: callToEnd.peer,
      reason,
    });
    return packet ? sendSignalRef.current?.(packet) === true : false;
  };

  const endAudioCall = ({ reason = 'ended', announce = true } = {}) => {
    const currentCall = callRef.current;
    if (currentCall.status === 'idle') return false;

    if (
      currentCall.status !== 'requesting' ||
      currentCall.direction === 'incoming'
    ) {
      sendCallEnd(currentCall, reason);
    }
    resetAudioCall();
    if (announce) notifyRef.current?.('Аудиовызов завершён.', 'info');
    return true;
  };

  const queueOrAddCandidate = async (candidate, callId) => {
    if (callRef.current.callId !== callId) return;
    const peerConnection = peerConnectionRef.current;
    if (!peerConnection || !peerConnection.remoteDescription) {
      pendingCandidatesRef.current.push(candidate);
      return;
    }
    try {
      await peerConnection.addIceCandidate(new RTCIceCandidate(candidate));
    } catch (error) {
      console.warn('[Call] Не удалось добавить ICE-кандидат', error);
    }
  };

  const flushPendingCandidates = async (callId) => {
    const candidates = pendingCandidatesRef.current;
    pendingCandidatesRef.current = [];
    for (const candidate of candidates) {
      await queueOrAddCandidate(candidate, callId);
    }
  };

  const createPeerConnection = (callId, peer) => {
    const connection = new RTCPeerConnection({ iceServers: [] });
    const incomingStream = new MediaStream();
    peerConnectionRef.current = connection;
    setRemoteStream(incomingStream);

    connection.onicecandidate = ({ candidate }) => {
      if (!candidate || callRef.current.callId !== callId) return;
      const packet = buildCallSignal({
        type: 'call_ice_candidate',
        callId,
        to: peer,
        candidate: candidate.toJSON(),
      });
      if (packet) sendSignalRef.current?.(packet);
    };

    connection.ontrack = (event) => {
      if (callRef.current.callId !== callId) return;
      event.streams[0]?.getTracks().forEach((track) => incomingStream.addTrack(track));
    };

    connection.onconnectionstatechange = () => {
      if (callRef.current.callId !== callId) return;
      if (connection.connectionState === 'connected') {
        clearCallTimeout();
        const nextCall = { ...callRef.current, status: 'active' };
        setCallState(nextCall);
        recordCallStarted(nextCall);
        return;
      }
      if (connection.connectionState === 'failed') {
        notifyRef.current?.('Не удалось установить аудиосоединение.', 'error');
        endAudioCall({ reason: 'ended', announce: false });
      }
    };

    return connection;
  };

  const startCallTimeout = (callId) => {
    clearCallTimeout();
    callTimeoutRef.current = window.setTimeout(() => {
      if (callRef.current.callId !== callId) return;
      notifyRef.current?.('Собеседник не ответил на вызов.', 'info');
      endAudioCall({ reason: 'cancelled', announce: false });
    }, CALL_TIMEOUT_MS);
  };

  const getMicrophone = async () => {
    if (
      !navigator.mediaDevices?.getUserMedia ||
      !globalThis.RTCPeerConnection ||
      !globalThis.MediaStream
    ) {
      throw new Error('Аудиовызовы не поддерживаются этим браузером.');
    }
    return navigator.mediaDevices.getUserMedia({
      audio: {
        autoGainControl: true,
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
      },
      video: false,
    });
  };

  const startAudioCall = async (peer) => {
    const target = String(peer || '').trim().toLowerCase();
    if (!target || callRef.current.status !== 'idle') return false;
    if (!globalThis.crypto?.randomUUID) {
      notifyRef.current?.('Браузер не поддерживает безопасный идентификатор вызова.', 'error');
      return false;
    }

    const callId = globalThis.crypto.randomUUID();
    setCallState({
      status: 'requesting',
      callId,
      peer: target,
      direction: 'outgoing',
    });

    let stream;
    try {
      stream = await getMicrophone();
      if (
        callRef.current.callId !== callId ||
        callRef.current.status !== 'requesting'
      ) {
        stopStream(stream);
        return false;
      }

      localStreamRef.current = stream;
      const connection = createPeerConnection(callId, target);
      stream.getTracks().forEach((track) => connection.addTrack(track, stream));
      const offer = await connection.createOffer();
      await connection.setLocalDescription(offer);
      const packet = buildCallSignal({
        type: 'call_offer',
        callId,
        to: target,
        sdp: connection.localDescription,
      });
      if (!packet || sendSignalRef.current?.(packet) !== true) {
        throw new Error('Сигнал вызова не отправлен.');
      }

      setCallState({
        status: 'calling',
        callId,
        peer: target,
        direction: 'outgoing',
      });
      startCallTimeout(callId);
      return true;
    } catch (error) {
      if (callRef.current.callId === callId) resetAudioCall();
      stopStream(stream);
      notifyRef.current?.(getMediaErrorMessage(error), 'error');
      return false;
    }
  };

  const acceptAudioCall = async () => {
    const currentCall = callRef.current;
    const offer = pendingOfferRef.current;
    if (currentCall.status !== 'incoming' || !offer) return false;

    setCallState({ ...currentCall, status: 'requesting' });
    let stream;
    try {
      stream = await getMicrophone();
      if (
        callRef.current.callId !== currentCall.callId ||
        callRef.current.status !== 'requesting'
      ) {
        stopStream(stream);
        return false;
      }

      localStreamRef.current = stream;
      const connection = createPeerConnection(currentCall.callId, currentCall.peer);
      stream.getTracks().forEach((track) => connection.addTrack(track, stream));
      await connection.setRemoteDescription(offer);
      await flushPendingCandidates(currentCall.callId);
      const answer = await connection.createAnswer();
      await connection.setLocalDescription(answer);
      const packet = buildCallSignal({
        type: 'call_answer',
        callId: currentCall.callId,
        to: currentCall.peer,
        sdp: connection.localDescription,
      });
      if (!packet || sendSignalRef.current?.(packet) !== true) {
        throw new Error('Сигнал ответа не отправлен.');
      }

      pendingOfferRef.current = null;
      setCallState({ ...currentCall, status: 'connecting' });
      return true;
    } catch (error) {
      if (callRef.current.callId === currentCall.callId) {
        sendCallEnd(currentCall, 'ended');
        resetAudioCall();
      }
      stopStream(stream);
      notifyRef.current?.(getMediaErrorMessage(error), 'error');
      return false;
    }
  };

  const declineAudioCall = () => {
    const currentCall = callRef.current;
    if (currentCall.status !== 'incoming') return false;
    sendCallEnd(currentCall, 'rejected');
    resetAudioCall();
    return true;
  };

  const handleIncomingCallSignal = async (packet) => {
    const signal = parseIncomingCallSignal(packet);
    if (!signal) return false;

    const currentCall = callRef.current;
    if (signal.type === 'call_offer') {
      if (currentCall.status !== 'idle') {
        const busyPacket = buildCallSignal({
          type: 'call_end',
          callId: signal.call_id,
          to: signal.from,
          reason: 'busy',
        });
        if (busyPacket) sendSignalRef.current?.(busyPacket);
        return false;
      }
      pendingOfferRef.current = signal.sdp;
      pendingCandidatesRef.current = [];
      setCallState({
        status: 'incoming',
        callId: signal.call_id,
        peer: signal.from,
        direction: 'incoming',
      });
      notifyRef.current?.('Входящий аудиовызов.', 'info', `@${signal.from}`);
      return true;
    }

    if (
      currentCall.status === 'idle' ||
      currentCall.callId !== signal.call_id ||
      currentCall.peer !== signal.from
    ) return false;

    if (signal.type === 'call_answer') {
      const connection = peerConnectionRef.current;
      if (!connection || currentCall.direction !== 'outgoing') return false;
      try {
        await connection.setRemoteDescription(signal.sdp);
        await flushPendingCandidates(signal.call_id);
        setCallState({ ...currentCall, status: 'connecting' });
        return true;
      } catch (error) {
        console.warn('[Call] Не удалось применить ответ собеседника', error);
        endAudioCall({ reason: 'ended', announce: false });
        notifyRef.current?.('Не удалось установить аудиосоединение.', 'error');
        return false;
      }
    }

    if (signal.type === 'call_ice_candidate') {
      await queueOrAddCandidate(signal.candidate, signal.call_id);
      return true;
    }

    const notices = {
      busy: 'Собеседник сейчас занят.',
      cancelled: 'Собеседник отменил вызов.',
      ended: 'Собеседник завершил вызов.',
      rejected: 'Собеседник отклонил вызов.',
    };
    resetAudioCall();
    notifyRef.current?.(notices[signal.reason] || 'Вызов завершён.', 'info');
    return true;
  };

  const handleCallRejection = (packet) => {
    const currentCall = callRef.current;
    if (
      packet?.type !== 'call_rejected' ||
      packet.call_id !== currentCall.callId
    ) return false;
    resetAudioCall();
    notifyRef.current?.('Сервер отклонил сигнал вызова.', 'error');
    return true;
  };

  useEffect(() => () => {
    const currentCall = callRef.current;
    if (
      currentCall.status !== 'idle' &&
      (currentCall.status !== 'requesting' || currentCall.direction === 'incoming')
    ) {
      const packet = buildCallSignal({
        type: 'call_end',
        callId: currentCall.callId,
        to: currentCall.peer,
        reason: 'ended',
      });
      if (packet) sendSignalRef.current?.(packet);
    }

    if (callTimeoutRef.current) window.clearTimeout(callTimeoutRef.current);
    if (callLoggedRef.current && callStartedAtRef.current !== null) {
      const durationSeconds = Math.max(
        0,
        Math.round((Date.now() - callStartedAtRef.current) / 1000),
      );
      onCallEndedRef.current?.({
        callId: currentCall.callId,
        peer: currentCall.peer,
        durationSeconds,
      });
    }
    callStartedAtRef.current = null;
    callLoggedRef.current = false;
    peerConnectionRef.current?.close();
    stopStream(localStreamRef.current);
  }, []);

  return {
    call,
    remoteStream,
    startAudioCall,
    acceptAudioCall,
    declineAudioCall,
    endAudioCall,
    handleIncomingCallSignal,
    handleCallRejection,
    resetAudioCall,
  };
}
