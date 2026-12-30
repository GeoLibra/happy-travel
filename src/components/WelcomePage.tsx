import React, { useState, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Flag, ArrowRight, Zap, Trophy, Cpu } from 'lucide-react';
import * as THREE from 'three';

import bgImage from '../img/IMG_9596.jpg';
import f1EngineSound from '../audio/f1-engine.mp3';
import ParticleBackground from './ParticleBackground';
import { markF1ManualInteraction } from '../lib/f1-showroom-interaction';
import {
  createF1WelcomeSequence,
  type F1WelcomeSequence,
} from '../lib/f1-welcome-sequence';
import {
  advanceIgnitionProgress,
  IGNITION_PROGRESS_CADENCE_MS,
} from '../lib/f1-ignition-progress';
import { ShowroomAssetManager } from './showroom/asset-manager';
import { useI18n } from '../i18n';

const F1_SHOWROOM_MODEL_URL = '/models/2026_redbull_rb22_showroom_v3.glb?v=rb22-3';

const StartLights = ({ progress, isPressing }: { progress: number, isPressing: boolean }) => {
  if (!isPressing && progress === 0) return null;

  const isGreen = progress >= 100;
  const lightsOn = isGreen ? 5 : Math.ceil(progress / 20);

  return (
    <div className="absolute top-8 sm:top-12 md:top-16 landscape:top-4 left-1/2 -translate-x-1/2 z-[70] flex gap-2 sm:gap-4 md:gap-6 landscape:gap-2 p-2.5 sm:p-5 landscape:p-2 bg-[#0b0e14]/90 backdrop-blur-xl rounded-xl border border-white/15 shadow-[0_20px_60px_rgba(0,0,0,0.85)] animate-in fade-in zoom-in duration-300">
      <div className="pointer-events-none absolute inset-x-4 top-0 h-[2px] bg-gradient-to-r from-transparent via-white/30 to-transparent" />
      {[...Array(5)].map((_, i) => {
        const isOn = i < lightsOn;
        const colorClass = isGreen
          ? 'bg-[#22c55e] shadow-[0_0_24px_#22c55e,0_0_54px_rgba(34,197,94,0.85),inset_0_2px_6px_rgba(255,255,255,0.65)]'
          : 'bg-[#E10600] shadow-[0_0_22px_#E10600,0_0_48px_rgba(225,6,0,0.85),inset_0_2px_6px_rgba(255,220,180,0.55)]';

        return (
          <div key={i} className="flex flex-col gap-1.5 sm:gap-3 landscape:gap-1 p-1 sm:p-2.5 landscape:p-1 bg-[#161920] rounded-lg border border-white/10 shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)]">
             <div className={`w-6 h-6 sm:w-10 sm:h-10 md:w-14 md:h-14 landscape:w-5 landscape:h-5 rounded-full transition-all duration-75 ${isOn ? colorClass : 'bg-white/[0.06] shadow-[inset_0_2px_6px_rgba(0,0,0,0.7)]'}`} />
             <div className={`w-6 h-6 sm:w-10 sm:h-10 md:w-14 md:h-14 landscape:w-5 landscape:h-5 rounded-full transition-all duration-75 ${isOn ? colorClass : 'bg-white/[0.06] shadow-[inset_0_2px_6px_rgba(0,0,0,0.7)]'}`} />
          </div>
        );
      })}
    </div>
  );
};

interface WelcomeProps {
  onEnter: () => void;
  onPrepareEnter?: () => void | Promise<void>;
}

const REASSEMBLY_BEFORE_ENTER_MS = 1600;
type IgnitionCtaState = 'loading' | 'idle' | 'charging' | 'ready' | 'entering';

const WelcomePage: React.FC<WelcomeProps> = ({ onEnter, onPrepareEnter }) => {
  const { t } = useI18n();
  const [mounted, setMounted] = useState(false);

  const [isPressing, setIsPressing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [simplyLovely, setSimplyLovely] = useState(false);
  const [modelLoading, setModelLoading] = useState(true);
  const [modelProgress, setModelProgress] = useState(0);
  const [loadedModel, setLoadedModel] = useState<THREE.Group | null>(null);
  const [isCarExploded, setIsCarExploded] = useState(false);
  const [isTransitioning, setIsTransitioning] = useState(false);
  const [glitchProgress, setGlitchProgress] = useState<number | null>(null);
  const audioRef = React.useRef<HTMLAudioElement | null>(null);
  const audioPlaybackActiveRef = React.useRef(false);
  const enterTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoExplodeTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const glitchFrameRef = React.useRef<number | null>(null);
  const automaticSequenceRef = React.useRef<F1WelcomeSequence | null>(null);
  const hasManualInteractionRef = React.useRef(false);
  const hasStartedEntryRef = React.useRef(false);
  const ignoreNextEnterClickRef = React.useRef(false);
  const pointerStartedReadyRef = React.useRef(false);
  const progressRef = React.useRef(0);
  const ignitionCtaState: IgnitionCtaState = isTransitioning
    ? 'entering'
    : progress >= 100
      ? 'ready'
      : isPressing || progress > 0
        ? 'charging'
        : modelLoading
          ? 'loading'
          : 'idle';

  const stopIgnitionAudio = useCallback(() => {
    audioPlaybackActiveRef.current = false;
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
  }, []);

  const cancelAutomaticShowroomSequence = useCallback(() => {
    if (autoExplodeTimerRef.current) {
      clearTimeout(autoExplodeTimerRef.current);
      autoExplodeTimerRef.current = null;
    }
    if (glitchFrameRef.current !== null) {
      cancelAnimationFrame(glitchFrameRef.current);
      glitchFrameRef.current = null;
    }
    automaticSequenceRef.current?.cancel();
    automaticSequenceRef.current = null;
    setGlitchProgress(null);
  }, []);

  const handleCarManualInteraction = useCallback(() => {
    markF1ManualInteraction(
      hasManualInteractionRef,
      autoExplodeTimerRef,
      clearTimeout,
    );
    cancelAutomaticShowroomSequence();
  }, [cancelAutomaticShowroomSequence]);

  const toggleExplodedView = useCallback(() => {
    if (isTransitioning) return;

    handleCarManualInteraction();
    setIsCarExploded((value) => !value);
  }, [handleCarManualInteraction, isTransitioning]);

  const enterAfterReassembly = useCallback(() => {
    if (isTransitioning) return;

    cancelAutomaticShowroomSequence();
    setIsTransitioning(true);
    setIsCarExploded(false);
    enterTimerRef.current = setTimeout(() => {
      onEnter();
    }, REASSEMBLY_BEFORE_ENTER_MS);
  }, [cancelAutomaticShowroomSequence, isTransitioning, onEnter]);

  const triggerPreparedEnter = useCallback(() => {
    if (hasStartedEntryRef.current) return;
    hasStartedEntryRef.current = true;

    try {
      const preparation = onPrepareEnter?.();
      if (preparation) {
        void preparation.catch((error) => {
          console.error('[WelcomePage] Entry preparation failed:', error);
        });
      }
    } catch (error) {
      console.error('[WelcomePage] Entry preparation failed:', error);
    }
    enterAfterReassembly();
  }, [enterAfterReassembly, onPrepareEnter]);

  const handleEnter = useCallback((event?: React.MouseEvent<HTMLButtonElement>) => {
    if (event) {
      const rect = event.currentTarget.getBoundingClientRect();
      const isInsideButton = event.clientX >= rect.left
        && event.clientX <= rect.right
        && event.clientY >= rect.top
        && event.clientY <= rect.bottom;
      if (!isInsideButton) return;
    }
    if (ignoreNextEnterClickRef.current) {
      ignoreNextEnterClickRef.current = false;
      return;
    }
    if (ignitionCtaState !== 'ready') return;
    if (progress < 100 || hasStartedEntryRef.current) return;
    triggerPreparedEnter();
  }, [ignitionCtaState, progress, triggerPreparedEnter]);

  const handleTagClick = () => {
    setSimplyLovely(true);
    setTimeout(() => {
      setSimplyLovely(false);
    }, 3000);
  };

  useEffect(() => {
    setMounted(true);
    const assetManager = new ShowroomAssetManager();
    assetManager.loadModel<{ scene: THREE.Group }>(F1_SHOWROOM_MODEL_URL, (p) => {
      setModelProgress(p);
    }).then((result) => {
      if (result.success && result.data?.scene) {
        setLoadedModel(result.data.scene);
        setTimeout(() => setModelLoading(false), 500);
      } else {
        console.error("[WelcomePage] Model preloading failed:", result.error);
        setModelLoading(false);
      }
    }).catch((err) => {
      console.error("[WelcomePage] Model preloading failed:", err);
      setModelLoading(false);
    });

    return () => {
      setLoadedModel(null);
      assetManager.dispose();
    };
  }, []);

  useEffect(() => () => {
    if (enterTimerRef.current) clearTimeout(enterTimerRef.current);
    stopIgnitionAudio();
    cancelAutomaticShowroomSequence();
  }, [cancelAutomaticShowroomSequence, stopIgnitionAudio]);

  useEffect(() => {
    progressRef.current = progress;
  }, [progress]);

  useEffect(() => {
    if (
      progress < 100
      || isTransitioning
      || hasManualInteractionRef.current
      || automaticSequenceRef.current
    ) return;

    let sequence: F1WelcomeSequence;
    sequence = createF1WelcomeSequence({
      requestAnimationFrame: (callback) => {
        const frame = requestAnimationFrame((now) => {
          glitchFrameRef.current = null;
          callback(now);
        });
        glitchFrameRef.current = frame;
        return frame;
      },
      cancelAnimationFrame: (frame) => {
        cancelAnimationFrame(frame);
        if (glitchFrameRef.current === frame) glitchFrameRef.current = null;
      },
      onGlitchProgress: setGlitchProgress,
      onExplode: () => {
        automaticSequenceRef.current = null;
        setIsCarExploded(true);
      },
    });
    automaticSequenceRef.current = sequence;
    sequence.start(performance.now());

    return () => {
      sequence.cancel();
      if (automaticSequenceRef.current === sequence) {
        automaticSequenceRef.current = null;
      }
      glitchFrameRef.current = null;
    };
  }, [isTransitioning, progress]);

  useEffect(() => {
    let interval: ReturnType<typeof setInterval> | null = null;
    const currentProgress = progressRef.current;

    const startProgression = (startProgress: number) => {
      let lastTickAt = performance.now();
      let progression = {
        progress: startProgress,
        remainderMs: 0,
      };
      interval = setInterval(() => {
        const now = performance.now();
        progression = advanceIgnitionProgress(progression, now - lastTickAt);
        lastTickAt = now;
        progressRef.current = progression.progress;
        setProgress(progression.progress);
        if (progression.progress >= 100 && interval !== null) {
          clearInterval(interval);
          interval = null;
        }
      }, IGNITION_PROGRESS_CADENCE_MS);
    };

    if (isPressing && currentProgress < 100) {
      startProgression(currentProgress);
    } else if (!isPressing && currentProgress < 30) {
      progressRef.current = 0;
      setProgress(0);
      stopIgnitionAudio();
    } else if (!isPressing && currentProgress >= 30 && currentProgress < 100) {
      startProgression(currentProgress);
    }

    return () => {
      if (interval !== null) clearInterval(interval);
    };
  }, [isPressing, stopIgnitionAudio]);



  if (!mounted) return null;

  return (
    <div
      className="fixed inset-0 z-50 overflow-hidden font-sans overscroll-none select-none touch-none"
      style={{
        backgroundImage: `url(${bgImage})`,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
        backgroundRepeat: 'no-repeat',
        WebkitTouchCallout: 'none',
        WebkitUserSelect: 'none',
      }}
    >

      <div className="absolute inset-0 bg-[#001A30]/80 mix-blend-multiply" />

      {/* Background Animated Elements */}
      <div className="absolute inset-0 w-full h-full opacity-60 pointer-events-none">
        <div className="absolute top-0 right-0 w-full h-full bg-[radial-gradient(circle_at_top_right,_#E10600_0%,_transparent_50%)]" />
        <div className="absolute bottom-0 left-0 w-full h-full bg-[radial-gradient(circle_at_bottom_left,_#FFB800_0%,_transparent_50%)]" />
      </div>

      {/* Grid Pattern */}
      <div
        className="absolute inset-0 w-full h-full pointer-events-none"
        style={{
          backgroundImage: 'linear-gradient(rgba(255, 255, 255, 0.05) 1px, transparent 1px), linear-gradient(90deg, rgba(255, 255, 255, 0.05) 1px, transparent 1px)',
          backgroundSize: '40px 40px',
          transform: 'perspective(500px) rotateX(60deg) translateY(-100px) scale(3)',
          transformOrigin: 'top center',
          opacity: 0.5
        }}
      />

      <ParticleBackground
        isPressing={isPressing}
        progress={progress}
        audioRef={audioRef}
        loadedModel={loadedModel}
        exploded={isCarExploded}
        glitchProgress={glitchProgress}
        onCarClick={toggleExplodedView}
        onCarManualInteraction={handleCarManualInteraction}
      />

      <StartLights progress={progress} isPressing={isPressing} />

      {/* Simply Lovely Easter Egg */}
      <AnimatePresence>
        {simplyLovely && (
          <motion.div
            initial={{ scale: 0, opacity: 0, y: 100 }}
            animate={{ scale: 1, opacity: 1, y: 0 }}
            exit={{ scale: 0, opacity: 0, y: -100 }}
            onClick={() => setSimplyLovely(false)}
            className="fixed inset-0 z-[100] flex flex-col items-center justify-center pointer-events-auto cursor-pointer"
          >
            <div className="bg-[#FFB800] p-8 rounded-3xl shadow-[0_0_50px_rgba(255,184,0,0.5)] border-4 border-white transform -skew-x-12">
              <div className="text-[#001A30] text-5xl font-black italic mb-2 tracking-tighter skew-x-12">
                SIMPLY LOVELY!
              </div>
              <div className="flex justify-center skew-x-12">
                <Trophy size={60} className="text-[#001A30] fill-[#001A30]" />
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Startup Loading Hint - Blocking Entry */}
      <AnimatePresence>
        {modelLoading && (
          <motion.div
            key="loading-overlay"
            initial={{ opacity: 1 }}
            exit={{ opacity: 0, scale: 1.05 }}
            transition={{ duration: 0.8, ease: [0.43, 0.13, 0.23, 0.96] }}
            className="fixed inset-0 z-[110] bg-[#001A30] flex flex-col items-center justify-center p-6 text-center"
          >
            <div className="max-w-md w-full">
              <motion.div
                animate={{ rotate: 360 }}
                transition={{ repeat: Infinity, duration: 2, ease: "linear" }}
                className="mb-8 inline-block"
              >
                <Cpu size={48} className="text-[#FFB800]" />
              </motion.div>

              <h3 className="text-white text-xl font-black italic tracking-tighter uppercase mb-2 transform -skew-x-12">
                RACE PREP IN PROGRESS
              </h3>

              <p className="text-slate-400 text-xs font-bold uppercase tracking-[0.2em] mb-8">
                {modelProgress < 100 ? `Downloading Telemetry Data... ${modelProgress}%` : "CALIBRATING ENGINE..."}
              </p>

              <div className="relative h-1.5 w-full bg-white/10 rounded-full overflow-hidden shadow-inner">
                <motion.div
                  initial={{ width: 0 }}
                  animate={{ width: `${modelProgress}%` }}
                  className="absolute top-0 left-0 h-full bg-gradient-to-r from-[#E10600] to-[#FFB800] shadow-[0_0_15px_#E10600]"
                />
              </div>

              <div className="mt-4 flex justify-between items-center text-[9px] font-black text-slate-500 tracking-widest uppercase italic transform -skew-x-12">
                <span>RB22 SYSTEM INIT</span>
                <motion.span
                  animate={{ opacity: [1, 0, 1] }}
                  transition={{ repeat: Infinity, duration: 1 }}
                >
                  CONNECTED
                </motion.span>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 主内容 */}
      <div className={`transition-opacity duration-1000 absolute inset-0 z-[70] pointer-events-none ${modelLoading ? 'opacity-0' : 'opacity-100'}`}>
        <div className="absolute inset-0 flex flex-col items-center justify-center px-4 py-4 sm:py-8 landscape:py-2 pointer-events-none overflow-hidden">
          <div className="flex flex-col items-center text-center max-w-4xl w-full pointer-events-none">

            {/* Tag */}
            <motion.div
              initial={{ y: -50, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              transition={{ duration: 0.6, delay: 0.2, ease: "easeOut" }}
              onClick={handleTagClick}
              className="inline-flex items-center gap-2 px-3 sm:px-4 py-1 sm:py-1.5 rounded-sm bg-[#E10600] text-white text-xs sm:text-sm font-bold tracking-[0.2em] mb-3 sm:mb-6 landscape:mb-2 shadow-[0_0_15px_rgba(225,6,0,0.5)] transform -skew-x-12 cursor-pointer active:scale-95 transition-transform pointer-events-auto select-none"
            >
              <Flag size={14} className="skew-x-12" />
              <span className="skew-x-12">RACE WEEKEND</span>
            </motion.div>

            {/* Title */}
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ duration: 0.8, delay: 0.4, ease: "easeOut" }}
              className="relative"
            >
              <h1 className="text-4xl sm:text-6xl md:text-8xl landscape:text-5xl font-black text-white tracking-tighter uppercase italic">
                Ready To
                <span className="text-transparent bg-clip-text bg-gradient-to-r from-[#E10600] to-[#FFB800]"> Race</span>
              </h1>
            </motion.div>

            {/* Subtitle */}
            <motion.div
              initial={{ y: 30, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              transition={{ duration: 0.6, delay: 0.8, ease: "easeOut" }}
              className="mt-3 mb-4 sm:mt-6 sm:mb-8 landscape:mt-2 landscape:mb-3 flex flex-col items-center gap-1.5"
            >

              <h2 className="text-xl sm:text-2xl md:text-3xl landscape:text-xl font-bold text-white tracking-wide uppercase">
                {t('welcome.heading')}
              </h2>

              {/* 这里是优化后的部分 */}
              <div className="text-[#A0AAB4] text-sm sm:text-base md:text-lg landscape:text-sm font-medium tracking-wide mt-2 landscape:mt-1 px-4 flex flex-col items-start gap-1 landscape:gap-0.5">

                <p className="pl-0">
                  {t('welcome.line1')}
                </p>

                <p className="pl-8 sm:pl-12">
                  {t('welcome.line2')}
                </p>

              </div>
            </motion.div>

            {/* Button */}
            <motion.div
              initial={{ y: 50, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              transition={{ duration: 0.8, delay: 1.2, ease: "backOut" }}
              className="mb-6 sm:mb-0 landscape:mb-4"
            >
            <button
              data-f1-welcome-action="enter"
              onPointerDown={(event) => {
                ignoreNextEnterClickRef.current = false;
                pointerStartedReadyRef.current = progressRef.current >= 100;
                event.currentTarget.setPointerCapture?.(event.pointerId);
                if (pointerStartedReadyRef.current || modelLoading) return;
                setIsPressing(true);
                const alreadyCommitted = progressRef.current >= 30;
                audioPlaybackActiveRef.current = true;
                if (audioRef.current && (!alreadyCommitted || audioRef.current.paused)) {
                  if (!alreadyCommitted) {
                    audioRef.current.currentTime = 0;
                  }
                  const playPromise = audioRef.current.play();
                  if (playPromise) {
                    void playPromise.then(() => {
                      if (!audioPlaybackActiveRef.current && audioRef.current) {
                        audioRef.current.pause();
                        audioRef.current.currentTime = 0;
                      }
                    }).catch(() => {});
                  }
                }
              }}
              onPointerMove={(event) => {
                if (!event.currentTarget.hasPointerCapture?.(event.pointerId)) return;
                const rect = event.currentTarget.getBoundingClientRect();
                const isInsideButton = event.clientX >= rect.left
                  && event.clientX <= rect.right
                  && event.clientY >= rect.top
                  && event.clientY <= rect.bottom;
                if (!isInsideButton) ignoreNextEnterClickRef.current = true;
              }}
              onPointerUp={(event) => {
                if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
                  event.currentTarget.releasePointerCapture(event.pointerId);
                }
                const rect = event.currentTarget.getBoundingClientRect();
                const isInsideButton = event.clientX >= rect.left
                  && event.clientX <= rect.right
                  && event.clientY >= rect.top
                  && event.clientY <= rect.bottom;
                if (!isInsideButton) ignoreNextEnterClickRef.current = true;
                const isCommitted = progressRef.current >= 30;
                setProgress((value) => (
                  value >= 30 || isCommitted ? Math.max(value, 30) : 0
                ));
                if (!isCommitted) {
                  progressRef.current = 0;
                  stopIgnitionAudio();
                }
                setIsPressing(false);
                if (!pointerStartedReadyRef.current) {
                  ignoreNextEnterClickRef.current = true;
                }
                pointerStartedReadyRef.current = false;
              }}
              onPointerCancel={(event) => {
                if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
                  event.currentTarget.releasePointerCapture(event.pointerId);
                }
                const isCommitted = progressRef.current >= 30;
                if (!isCommitted) {
                  progressRef.current = 0;
                  setProgress(0);
                  stopIgnitionAudio();
                }
                setIsPressing(false);
                pointerStartedReadyRef.current = false;
              }}
              onKeyDown={(event) => {
                if (event.repeat || (event.key !== ' ' && event.key !== 'Enter')) return;
                event.preventDefault();
                if (modelLoading) return;
                if (progressRef.current >= 100) {
                  ignoreNextEnterClickRef.current = true;
                  triggerPreparedEnter();
                  return;
                }
                ignoreNextEnterClickRef.current = true;
                setIsPressing(true);
                const alreadyCommitted = progressRef.current >= 30;
                audioPlaybackActiveRef.current = true;
                if (audioRef.current && (!alreadyCommitted || audioRef.current.paused)) {
                  if (!alreadyCommitted) {
                    audioRef.current.currentTime = 0;
                  }
                  const playPromise = audioRef.current.play();
                  if (playPromise) {
                    void playPromise.then(() => {
                      if (!audioPlaybackActiveRef.current && audioRef.current) {
                        audioRef.current.pause();
                        audioRef.current.currentTime = 0;
                      }
                    }).catch(() => {});
                  }
                }
              }}
              onKeyUp={(event) => {
                if (event.key !== ' ' && event.key !== 'Enter') return;
                event.preventDefault();
                const isCommitted = progressRef.current >= 30;
                setProgress((value) => (
                  value >= 30 || isCommitted ? Math.max(value, 30) : 0
                ));
                if (!isCommitted) {
                  progressRef.current = 0;
                  stopIgnitionAudio();
                }
                setIsPressing(false);
              }}
              onClick={handleEnter}
              className="group relative z-[90] inline-flex items-center justify-center gap-2 px-10 py-4 w-[280px] sm:w-[360px] bg-[#FFB800] text-[#001A30] font-black text-lg sm:text-2xl uppercase tracking-wider transform -skew-x-12 pointer-events-auto cursor-pointer select-none overflow-hidden shadow-[0_12px_36px_rgba(255,184,0,0.28)] border border-white/25 transition-shadow duration-200 hover:shadow-[0_14px_42px_rgba(225,6,0,0.45)]"
            >

              <div
                className="absolute left-0 top-0 bottom-0 bg-gradient-to-r from-[#C80500] via-[#E10600] to-[#FF2A1A]"
                style={{ width: `${progress}%` }}
              >
                {progress > 0 && progress < 100 && (
                  <div className="absolute right-0 top-0 bottom-0 w-3 bg-gradient-to-r from-transparent to-white/80 blur-[1px]" />
                )}
              </div>

<span className="relative z-10 flex items-center gap-2 skew-x-12 w-[240px] justify-center text-base sm:text-lg whitespace-nowrap">
  <Zap size={18} className="flex-shrink-0"/>
  <span className="flex-shrink-0">
    {ignitionCtaState === 'entering'
      ? "REASSEMBLING..."
      : ignitionCtaState === 'ready'
        ? "ENTER"
        : ignitionCtaState === 'charging'
          ? `ENGINE STARTING ${progress}%`
          : ignitionCtaState === 'loading'
            ? "CALIBRATING..."
            : "HOLD TO START"}
  </span>
  <ArrowRight size={20} className="flex-shrink-0"/>
</span>

            </button>

            <audio
              ref={audioRef}
              src={f1EngineSound}
              preload="auto"
            />

            </motion.div>

            {/* Keep this slot mounted so reaching 100% cannot move the centered content. */}
            <div className="h-8 sm:h-9 mt-3" aria-hidden="true" />


            {/* Glitch Overlay & Stats */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 2, duration: 1 }}
              className="mt-4 sm:mt-12 flex flex-col items-center justify-center pointer-events-none gap-3"
            >
              <div className="relative flex items-center justify-center text-[10px] sm:text-xs font-mono font-bold tracking-[0.15em] sm:tracking-[0.2em] transform -skew-x-12">
                <span className="relative z-10 text-transparent bg-clip-text bg-gradient-to-r from-slate-400 to-[#FFB800]">
                  // MAX VERSTAPPEN #3 // ORACLE RED BULL RACING · RB22
                </span>
                <span className="absolute left-[1px] top-0 z-0 text-[#E10600] opacity-70 animate-[glitch_3s_infinite_linear_alternate-reverse] mix-blend-screen whitespace-nowrap">
                  // MAX VERSTAPPEN #3 // ORACLE RED BULL RACING · RB22
                </span>
                <span className="absolute -left-[1px] top-0 z-0 text-[#001A30] opacity-80 animate-[glitch_2s_infinite_linear_alternate] mix-blend-screen whitespace-nowrap">
                  // MAX VERSTAPPEN #3 // ORACLE RED BULL RACING · RB22
                </span>
              </div>

              <motion.div
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 2.5, duration: 0.8 }}
                className="flex flex-wrap items-center justify-center gap-3 sm:gap-4 text-[10px] font-bold text-slate-400 uppercase tracking-widest px-4"
              >
                <div className="flex items-center gap-1"><div className="w-2 h-2 rounded-full bg-[#FFB800] animate-pulse" /><span>4x World Champion</span></div>
                <div className="w-px h-3 bg-slate-600 hidden sm:block" />
                <div className="flex items-center gap-1"><div className="w-2 h-2 rounded-full bg-[#E10600] animate-pulse" style={{ animationDelay: '0.5s' }} /><span>71 Wins</span></div>
                <div className="w-px h-3 bg-slate-600 hidden sm:block" />
                <div className="flex items-center gap-1"><div className="w-2 h-2 rounded-full bg-[#001A30] animate-pulse" style={{ animationDelay: '1s' }} /><span>48 Pole Positions</span></div>
              </motion.div>
            </motion.div>
          </div>
        </div>
      </div>

    </div>
  );
};

export default WelcomePage;
