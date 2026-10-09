import React, { useRef } from 'react';
import { motion, useScroll, useTransform, useReducedMotion } from 'framer-motion';

interface AnimatedCharacterProps {
  char: string;
  progress: any;
  start: number;
  end: number;
  shouldReduceMotion: boolean;
}

const AnimatedCharacter: React.FC<AnimatedCharacterProps> = ({
  char,
  progress,
  start,
  end,
  shouldReduceMotion,
}) => {
  const opacity = useTransform(progress, [start, end], [0.2, 1]);

  if (shouldReduceMotion) {
    return <span>{char}</span>;
  }

  return (
    <span className="relative inline-block">
      <span className="opacity-0 select-none pointer-events-none">{char}</span>
      <motion.span style={{ opacity }} className="absolute inset-0 select-none">
        {char}
      </motion.span>
    </span>
  );
};

export interface AnimatedTextProps {
  text: string;
  className?: string;
  style?: React.CSSProperties;
}

export const AnimatedText: React.FC<AnimatedTextProps> = ({
  text,
  className = '',
  style,
}) => {
  const containerRef = useRef<HTMLParagraphElement>(null);
  const shouldReduceMotion = useReducedMotion();
  const { scrollYProgress } = useScroll({
    target: containerRef,
    offset: ['start 0.8', 'end 0.2'],
  });

  const totalLength = text.length;
  let runningIndex = 0;
  const words = text.split(' ');

  return (
    <p
      ref={containerRef}
      aria-label={text}
      className={className}
      style={style}
    >
      <span aria-hidden="true">
        {words.map((word, wordIndex) => {
          const wordStartIndex = runningIndex;
          runningIndex += word.length + 1; // +1 for the space

          return (
            <React.Fragment key={wordIndex}>
              <span className="inline-block whitespace-nowrap">
                {Array.from(word).map((char, charOffset) => {
                  const charIndex = wordStartIndex + charOffset;
                  const start = Math.max(0, charIndex / totalLength);
                  const end = Math.min(1, (charIndex + 2) / totalLength);

                  return (
                    <AnimatedCharacter
                      key={charOffset}
                      char={char}
                      progress={scrollYProgress}
                      start={start}
                      end={end}
                      shouldReduceMotion={Boolean(shouldReduceMotion)}
                    />
                  );
                })}
              </span>
              {wordIndex < words.length - 1 && <span>&nbsp;</span>}
            </React.Fragment>
          );
        })}
      </span>
    </p>
  );
};
