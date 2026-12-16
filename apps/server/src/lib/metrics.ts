/** Minimal Prometheus-compatible metrics registry (observability requirement 06/09). */
export class MetricsRegistry {
  private readonly counters = new Map<string, number>();
  private readonly histograms = new Map<string, { count: number; sum: number }>();

  increment(name: string, labels: Record<string, string> = {}, value = 1): void {
    const key = this.formatKey(name, labels);
    this.counters.set(key, (this.counters.get(key) ?? 0) + value);
  }

  observe(name: string, milliseconds: number, labels: Record<string, string> = {}): void {
    const key = this.formatKey(name, labels);
    const current = this.histograms.get(key) ?? { count: 0, sum: 0 };
    current.count += 1;
    current.sum += milliseconds;
    this.histograms.set(key, current);
  }

  private formatKey(name: string, labels: Record<string, string>): string {
    const entries = Object.entries(labels).map(([key, value]) => `${key}="${String(value).replace(/"/g, '\\"')}"`);
    return entries.length > 0 ? `${name}{${entries.join(",")}}` : name;
  }

  render(): string {
    const lines: string[] = [];
    for (const [key, value] of this.counters) lines.push(`${key} ${value}`);
    for (const [key, value] of this.histograms) {
      lines.push(`${key}_count ${value.count}`);
      lines.push(`${key}_sum ${value.sum.toFixed(3)}`);
    }
    return `${lines.join("\n")}\n`;
  }
}
