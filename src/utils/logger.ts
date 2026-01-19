import fs from 'fs-extra';
import path from 'path';

type LogLevel = 'debug' | 'info' | 'warn' | 'error';

interface LogEntry {
  timestamp: string;
  level: LogLevel;
  context?: string;
  message: string;
  data?: unknown;
}

class Logger {
  private logBuffer: LogEntry[] = [];
  private logDir: string;

  constructor() {
    this.logDir = path.join(process.cwd(), 'data', 'analytics');
  }

  private formatTimestamp(): string {
    return new Date().toISOString();
  }

  private log(level: LogLevel, message: string, context?: string, data?: unknown): void {
    const entry: LogEntry = {
      timestamp: this.formatTimestamp(),
      level,
      context,
      message,
      data,
    };

    this.logBuffer.push(entry);

    // Console output with colors
    const colors = {
      debug: '\x1b[90m',  // gray
      info: '\x1b[36m',   // cyan
      warn: '\x1b[33m',   // yellow
      error: '\x1b[31m',  // red
    };
    const reset = '\x1b[0m';

    const contextStr = context ? `[${context}]` : '';
    const dataStr = data ? ` ${JSON.stringify(data)}` : '';

    console.log(
      `${colors[level]}${entry.timestamp} ${level.toUpperCase().padEnd(5)} ${contextStr} ${message}${dataStr}${reset}`
    );
  }

  debug(message: string, context?: string, data?: unknown): void {
    this.log('debug', message, context, data);
  }

  info(message: string, context?: string, data?: unknown): void {
    this.log('info', message, context, data);
  }

  warn(message: string, context?: string, data?: unknown): void {
    this.log('warn', message, context, data);
  }

  error(message: string, context?: string, data?: unknown): void {
    this.log('error', message, context, data);
  }

  // Structured logging for crawl attempts
  crawlAttempt(firmName: string, phase: string, attempt: number, result: 'success' | 'fail', details?: unknown): void {
    this.info(
      `${result === 'success' ? '✓' : '✗'} ${phase} attempt ${attempt}`,
      firmName,
      details
    );
  }

  // Batch summary
  batchSummary(batchId: string, stats: { total: number; success: number; failed: number }): void {
    const rate = ((stats.success / stats.total) * 100).toFixed(1);
    this.info(
      `Batch ${batchId} completed: ${stats.success}/${stats.total} (${rate}%)`,
      'BATCH',
      stats
    );
  }

  // Save logs to file
  async saveLogs(filename: string): Promise<void> {
    await fs.ensureDir(this.logDir);
    const filepath = path.join(this.logDir, filename);
    await fs.writeJson(filepath, this.logBuffer, { spaces: 2 });
    this.info(`Logs saved to ${filepath}`, 'LOGGER');
  }

  // Get buffered logs
  getLogs(): LogEntry[] {
    return [...this.logBuffer];
  }

  // Clear buffer
  clearBuffer(): void {
    this.logBuffer = [];
  }
}

export const logger = new Logger();
