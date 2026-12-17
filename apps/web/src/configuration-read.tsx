import { humanText, businessNumber } from './business-numbers';
import type { ReactNode } from 'react';
import {
  Button,
  Collapse,
  Descriptions,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import {
  testConfigurationDtoSchema,
  type TestConfigurationView,
} from '../../../packages/contracts/src/test-configuration';
import { EditorDrawer } from './editor-drawer';
import { nightTablePagination } from './table-pagination';

type References = ReadonlyMap<string, TestConfigurationView>;
type Entry = TestConfigurationView['content'];
type FullConfiguration = Extract<
  TestConfigurationView,
  { hasCredential: boolean }
>;

function relatedName(refs: References, id: string | null) {
  if (!id) return '未指定';
  const content = refs.get(id)?.content;
  if (!content) return '未取得名称';
  return (
    content.name + ('active' in content && !content.active ? '（已停用）' : '')
  );
}
function summary(content: Entry, refs: References) {
  if (content.kind === 'binding')
    return [
      relatedName(refs, content.environmentId),
      relatedName(refs, content.purposeId),
      relatedName(refs, content.accountId),
    ].join(' · ');
  if (content.kind === 'environment' && 'baseUrls' in content)
    return Object.entries(content.baseUrls)
      .map(([alias, url]) => alias + ' · ' + url)
      .join('，');
  if (content.kind === 'databaseConnection')
    return relatedName(refs, content.environmentId) + ' · ' + content.driver;
  return content.description;
}
function status(content: Entry) {
  if (!('active' in content)) return '不可见';
  return content.active ? <Tag color="green">启用</Tag> : <Tag>已停用</Tag>;
}
function usesCredential(content: Entry) {
  return (
    content.kind === 'account' ||
    content.kind === 'databaseConnection' ||
    (content.kind === 'authProfile' && content.authentication.mode === 'token')
  );
}
function eligibilityOrCredential(row: TestConfigurationView) {
  const { content } = row;
  if (content.kind === 'environment') {
    if (!('baseUrls' in content)) return '不可见';
    if (!content.allowApiRegressionQualification) return '未允许验证';
    return content.active ? (
      <Tag color="green">可验证资格</Tag>
    ) : (
      '允许验证（停用中）'
    );
  }
  if (!usesCredential(content)) return '不适用';
  return 'hasCredential' in row
    ? row.hasCredential
      ? '已配置'
      : '未配置'
    : '不可见';
}
function configurationDetails(row: TestConfigurationView, refs: References) {
  const { content } = row;
  const items: { key: string; label: string; children: ReactNode }[] = [];
  const field = (label: string, value: ReactNode) =>
    items.push({ key: label, label, children: value });
  const pairs = (label: string, values: Record<string, string>) =>
    field(
      label,
      Object.keys(values).length
        ? Object.entries(values).map(([name, value]) => (
            <div key={name}>
              <strong>{name}</strong>　{value}
            </div>
          ))
        : '无',
    );
  field('状态', status(content));
  if ('description' in content) field('说明', content.description || '无');
  if (content.kind === 'environment' || usesCredential(content))
    field(
      content.kind === 'environment' ? '接口回归' : '凭据',
      eligibilityOrCredential(row),
    );
  if (content.kind === 'environment' && 'baseUrls' in content) {
    pairs('服务地址', content.baseUrls);
    pairs('公共变量', content.variables);
  }
  if (content.kind === 'binding' || content.kind === 'databaseConnection')
    field('所属环境', relatedName(refs, content.environmentId));
  if (content.kind === 'binding') {
    field('账号用途', relatedName(refs, content.purposeId));
    field('测试账号', relatedName(refs, content.accountId));
    field('认证定义', relatedName(refs, content.authProfileId));
  }
  if (content.kind === 'databaseConnection') {
    field(
      '数据库类型',
      content.driver === 'postgresql' ? 'PostgreSQL' : 'MySQL',
    );
    if ('host' in content) {
      field('目标主机', content.host + ':' + content.port);
      field('数据库名', content.database);
      field('使用 TLS', content.tls ? '是' : '否');
    }
  }
  if (content.kind === 'authProfile') {
    const auth = content.authentication;
    field('认证方式', auth.mode === 'token' ? '固定 Token' : '登录提取');
    if (auth.mode === 'login') {
      field('服务别名', auth.baseUrlName);
      field('登录请求', auth.method + ' ' + auth.path);
      pairs('请求头', auth.headers);
      field(
        '请求体模板',
        <pre className="message-code">
          {humanText(JSON.stringify(auth.bodyTemplate, null, 2))}
        </pre>,
      );
      field('提取位置', auth.extractor.source + ' · ' + auth.extractor.path);
    }
    field(
      '注入位置',
      auth.destination.location + ' · ' + auth.destination.name,
    );
    field('值前缀', auth.destination.prefix || '无');
  }
  field(
    '配置编号',
    <Typography.Text copyable>{businessNumber(row.id)}</Typography.Text>,
  );
  field(
    '不可变修订编号',
    <Typography.Text copyable>
      {businessNumber(row.revisionId)}
    </Typography.Text>,
  );
  field('当前并发版本', row.rowVersion);
  return items;
}

export function ConfigurationRead({
  rows,
  references,
  canWrite,
  onEdit,
  onCredential,
  selected,
  onSelect,
  environment,
}: {
  rows: TestConfigurationView[];
  references: TestConfigurationView[];
  canWrite: boolean;
  onEdit: (row: FullConfiguration) => void;
  onCredential: (row: FullConfiguration) => void;
  selected: TestConfigurationView | null;
  onSelect: (row: TestConfigurationView | null) => void;
  environment: boolean;
}) {
  const refs = new Map(references.map((row) => [row.id, row]));
  const selectedEntry = testConfigurationDtoSchema.safeParse(selected);
  return (
    <>
      <Table<TestConfigurationView>
        className="configuration-table"
        rowKey="id"
        size="small"
        tableLayout="fixed"
        dataSource={rows}
        pagination={nightTablePagination(rows.length)}
        columns={[
          {
            title: '名称',
            render: (_, row) => (
              <div className="configuration-name">
                <strong>{row.content.name}</strong>
                <small>{summary(row.content, refs)}</small>
                {row.content.kind === 'environment' &&
                  references.map((ref) => {
                    const binding = ref.content;
                    return binding.kind === 'binding' &&
                      binding.environmentId === row.id ? (
                      <small key={ref.id}>
                        {relatedName(refs, binding.purposeId)} →{' '}
                        {relatedName(refs, binding.accountId)}
                        {!binding.active ? '（绑定已停用）' : ''}
                      </small>
                    ) : null;
                  })}
              </div>
            ),
          },
          {
            title: '修订编号',
            width: '18%',
            render: (_, row) => (
              <Typography.Text
                title={businessNumber(row.revisionId)}
                copyable={{ text: businessNumber(row.revisionId) }}
                className="configuration-revision"
              >
                {businessNumber(row.revisionId)}
              </Typography.Text>
            ),
          },
          {
            title: '状态',
            width: '12%',
            render: (_, row) => status(row.content),
          },
          {
            title: environment ? '接口回归' : '凭据',
            width: '17%',
            render: (_, row) => eligibilityOrCredential(row),
          },
          {
            title: '操作',
            width: canWrite ? '21%' : '13%',
            render: (_, row) => {
              const parsed = testConfigurationDtoSchema.safeParse(row);
              return (
                <div className="configuration-actions">
                  <Button
                    size="small"
                    type="link"
                    onClick={() => onSelect(row)}
                  >
                    查看
                  </Button>
                  {canWrite && parsed.success && (
                    <>
                      <Button
                        size="small"
                        type="link"
                        onClick={() => onEdit(parsed.data)}
                      >
                        维护
                      </Button>
                      {usesCredential(row.content) && (
                        <Button
                          size="small"
                          type="link"
                          onClick={() => onCredential(parsed.data)}
                        >
                          安全输入凭据
                        </Button>
                      )}
                    </>
                  )}
                </div>
              );
            },
          },
        ]}
      />
      <EditorDrawer
        open={selected !== null}
        title={selected?.content.name ?? '配置详情'}
        onCancel={() => onSelect(null)}
        width={590}
        destroyOnHidden
        footer={
          <Space>
            <Button onClick={() => onSelect(null)}>关闭</Button>
            {canWrite && selectedEntry.success && (
              <Button
                type="primary"
                onClick={() => {
                  onSelect(null);
                  onEdit(selectedEntry.data);
                }}
              >
                编辑
              </Button>
            )}
          </Space>
        }
      >
        {selected && (
          <>
            <Descriptions
              className="configuration-details"
              column={1}
              bordered
              items={configurationDetails(selected, refs)}
            />
            <Collapse
              className="section-alert"
              items={[
                {
                  key: 'metadata',
                  label: '当前权限可见的非秘密配置',
                  children: (
                    <pre className="message-code">
                      {humanText(JSON.stringify(selected.content, null, 2))}
                    </pre>
                  ),
                },
              ]}
            />
          </>
        )}
      </EditorDrawer>
    </>
  );
}
