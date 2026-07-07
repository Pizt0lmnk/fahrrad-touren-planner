export interface ResilienceOptions extends RequestInit {
  timeout?: number;   // default 20000ms
  attempts?: number;  // default 3 attempts
}

/**
 * Executes a fetch request with an AbortController timeout,
 * exponential backoff + jitter retries, and handling of Retry-After headers for 429s.
 * Only retries on network/timeout errors, 429, and 5xx statuses.
 */
export const fetchWithResilience = async (
  url: string,
  opts?: ResilienceOptions
): Promise<Response> => {
  const timeout = opts?.timeout ?? 20000;
  const maxAttempts = opts?.attempts ?? 3;
  
  let lastError: any = null;
  
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    let isTimeout = false;
    
    const timeoutId = setTimeout(() => {
      isTimeout = true;
      controller.abort();
    }, timeout);
    
    // Merge caller signal if present
    const callerSignal = opts?.signal;
    const onAbort = () => {
      controller.abort();
    };
    if (callerSignal) {
      if (callerSignal.aborted) {
        clearTimeout(timeoutId);
        throw callerSignal.reason || new Error('Aborted');
      }
      callerSignal.addEventListener('abort', onAbort);
    }
    
    try {
      const response = await fetch(url, {
        ...opts,
        signal: controller.signal
      });
      
      const isRetryableStatus = response.status === 429 || (response.status >= 500 && response.status < 600);
      
      if (isRetryableStatus && attempt < maxAttempts) {
        let delayMs = 1000 * Math.pow(2, attempt - 1); // exponential backoff
        // Equal jitter: half constant, half random
        delayMs = (delayMs / 2) + Math.random() * (delayMs / 2);
        
        // Honor Retry-After header on 429
        if (response.status === 429) {
          const retryAfter = response.headers.get('Retry-After');
          if (retryAfter) {
            const seconds = parseInt(retryAfter, 10);
            if (!isNaN(seconds)) {
              delayMs = seconds * 1000;
            } else {
              const dateMs = Date.parse(retryAfter);
              if (!isNaN(dateMs)) {
                delayMs = Math.max(0, dateMs - Date.now());
              }
            }
          }
        }
        
        console.warn(
          `Request to ${url} returned status ${response.status}. Retrying in ${Math.round(delayMs)}ms (attempt ${attempt}/${maxAttempts})...`
        );
        
        await new Promise(resolve => setTimeout(resolve, delayMs));
        continue;
      }
      
      return response;
    } catch (error: any) {
      lastError = error;
      
      // Determine if error is a timeout or network-level issue
      const isTimeoutError = isTimeout || (error?.name === 'AbortError' && isTimeout);
      const isCallerAborted = callerSignal?.aborted;
      
      if (isCallerAborted) {
        throw error;
      }
      
      if (attempt < maxAttempts) {
        let delayMs = 1000 * Math.pow(2, attempt - 1);
        delayMs = (delayMs / 2) + Math.random() * (delayMs / 2);
        
        const errorMsg = isTimeoutError ? 'Timeout' : error?.message || 'Network error';
        console.warn(
          `Request to ${url} failed with ${errorMsg}. Retrying in ${Math.round(delayMs)}ms (attempt ${attempt}/${maxAttempts})...`
        );
        
        await new Promise(resolve => setTimeout(resolve, delayMs));
      }
    } finally {
      clearTimeout(timeoutId);
      if (callerSignal) {
        callerSignal.removeEventListener('abort', onAbort);
      }
    }
  }
  
  if (lastError) {
    throw lastError;
  }
  
  throw new Error(`Request to ${url} failed after ${maxAttempts} attempts`);
};

/**
 * A minimal promise-semaphore to limit concurrency of async tasks.
 */
export function pLimit(concurrency: number) {
  const queue: Array<() => void> = [];
  let activeCount = 0;

  const next = () => {
    activeCount--;
    if (queue.length > 0) {
      const resolve = queue.shift();
      if (resolve) {
        activeCount++;
        resolve();
      }
    }
  };

  const run = async <T>(fn: () => Promise<T> | T): Promise<T> => {
    if (activeCount < concurrency) {
      activeCount++;
    } else {
      await new Promise<void>(resolve => {
        queue.push(resolve);
      });
    }
    try {
      return await fn();
    } finally {
      next();
    }
  };

  return run;
}
