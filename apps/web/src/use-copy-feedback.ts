import { useEffect, useState } from 'react';

export function useCopyFeedback() {
  const [feedback, setFeedback] = useState<{ key: string }>();
  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(undefined), 1800);
    return () => window.clearTimeout(timer);
  }, [feedback]);
  return [feedback?.key, (key: string) => setFeedback({ key })] as const;
}
