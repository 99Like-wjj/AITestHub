import { Dropdown, Tabs } from 'antd';
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AppIcon } from './app-icon';
import './api-section-tabs.css';

type Section = { key: string; label: ReactNode; children: ReactNode };

export function ApiSectionTabs({
  items,
  activeKey,
  onChange,
  className,
}: {
  items: Section[];
  activeKey?: string;
  onChange?: (key: string) => void;
  className?: string;
}) {
  const id = useId();
  const [local, setLocal] = useState(items[0]?.key);
  const active = activeKey ?? local ?? items[0]?.key;
  const [visible, setVisible] = useState<string[]>([]);
  const measure = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const sequence = items.map((item) => item.key).join(',');
  useLayoutEffect(() => {
    const container = bar.current,
      probe = measure.current;
    if (!container || !probe) return;
    function resize() {
      if (!container || !probe) return;
      const tabs = Array.from(probe.children);
      const more = tabs.pop();
      const available = container.clientWidth - 6;
      const width = (tab: Element) =>
        Math.ceil(tab.getBoundingClientRect().width) + 2;
      const all = tabs.reduce((n, tab) => n + width(tab), 0);
      const ordered = tabs
        .slice()
        .sort(
          (a, b) =>
            Number(b.getAttribute('data-key') === active) -
            Number(a.getAttribute('data-key') === active),
        );
      let remaining = available - (all > available && more ? width(more) : 0);
      const shown: string[] = [];
      for (const tab of ordered) {
        const key = tab.getAttribute('data-key');
        if (!key || remaining < width(tab)) break;
        shown.push(key);
        remaining -= width(tab);
      }
      setVisible((previous) =>
        previous.join(',') === shown.join(',') ? previous : shown,
      );
    }
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    for (const tab of probe.children) observer.observe(tab);
    return () => observer.disconnect();
  }, [sequence, active]);
  const extra = items.filter((item) => !visible.includes(item.key));
  function choose(key: string, focus = false) {
    if (onChange) onChange(key);
    else setLocal(key);
    if (focus)
      requestAnimationFrame(() =>
        document.getElementById(id + '-tab-' + key)?.focus(),
      );
  }
  const more = (
    <>
      更多
      <AppIcon name="down" />
    </>
  );
  return (
    <Tabs
      id={id}
      className={className ?? 'api-evidence-tabs'}
      {...(active && { activeKey: active })}
      items={items}
      renderTabBar={() => (
        <div className="api-section-bar" ref={bar}>
          <div aria-hidden className="api-section-probe" ref={measure}>
            {items.map(({ key, label }) => (
              <span key={key} data-key={key}>
                {label}
              </span>
            ))}
            <span>{more}</span>
          </div>
          <div role="tablist" className="api-section-visible">
            {items.map(
              ({ key, label }, index) =>
                visible.includes(key) && (
                  <button
                    type="button"
                    key={key}
                    role="tab"
                    id={id + '-tab-' + key}
                    aria-controls={id + '-panel-' + key}
                    aria-selected={key === active}
                    tabIndex={key === active ? 0 : -1}
                    onClick={() => choose(key)}
                    onKeyDown={(event) => {
                      const next =
                        event.key === 'ArrowLeft'
                          ? index - 1
                          : event.key === 'ArrowRight'
                            ? index + 1
                            : event.key === 'Home'
                              ? 0
                              : event.key === 'End'
                                ? items.length - 1
                                : null;
                      if (next === null) return;
                      event.preventDefault();
                      const target =
                        items[(next + items.length) % items.length];
                      if (target) choose(target.key, true);
                    }}
                  >
                    {label}
                  </button>
                ),
            )}
          </div>
          {!!extra.length && (
            <Dropdown
              trigger={['click']}
              menu={{
                items: extra.map(({ key, label }) => ({ key, label })),
                onClick: ({ key }) => choose(key, true),
              }}
            >
              <button type="button" aria-haspopup="menu">
                {more}
              </button>
            </Dropdown>
          )}
        </div>
      )}
    />
  );
}
