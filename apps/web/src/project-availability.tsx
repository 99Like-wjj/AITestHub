import { Button, Card } from 'antd';
import { AppIcon } from './app-icon';
import { PageHeading } from './page-heading';
import { ResultListState } from './result-list';

export const noAvailableProjects = '暂无可用项目';

export function projectAvailability(
  isPlatformAdmin: boolean,
  hasProjects: boolean,
) {
  if (hasProjects) return 'select';
  return isPlatformAdmin ? 'create' : 'no-access';
}

export function projectAvailabilityTitle(
  availability: ReturnType<typeof projectAvailability>,
): string {
  switch (availability) {
    case 'select':
      return '请选择项目';
    case 'create':
      return noAvailableProjects;
    case 'no-access':
      return '暂无可访问项目';
  }
}

export function ProjectRequiredPage({
  title,
  description,
  availability,
  readError,
  refreshing,
  onRetry,
  onCreate,
  onSelect,
  onWorkspace,
}: {
  title: string;
  description?: string;
  availability: ReturnType<typeof projectAvailability>;
  readError: string | undefined;
  refreshing: boolean;
  onRetry: () => void;
  onCreate: () => void;
  onSelect: () => void;
  onWorkspace: () => void;
}) {
  const content = {
    select: {
      description: '从顶部选择一个项目后继续。',
      action: (
        <Button type="primary" onClick={onSelect}>
          选择项目
        </Button>
      ),
    },
    create: {
      description: '创建项目后即可继续。',
      action: (
        <Button
          type="primary"
          icon={<AppIcon name="plus" />}
          onClick={onCreate}
        >
          创建项目
        </Button>
      ),
    },
    'no-access': {
      description: '请联系平台或项目管理员，将你加入项目。',
      action: <Button onClick={onWorkspace}>前往 AI 工作台</Button>,
    },
  }[availability];
  return (
    <>
      <PageHeading primaryLayout title={title} description={description} />
      <Card
        className="project-availability-card"
        styles={{ body: { padding: 0 } }}
      >
        {refreshing ? (
          <ResultListState state="loading" title="正在读取项目" />
        ) : readError ? (
          <ResultListState
            state="error"
            title="暂时无法读取项目"
            description={readError}
            action={<Button onClick={onRetry}>重试</Button>}
          />
        ) : (
          <ResultListState
            size="page"
            state="empty"
            title={projectAvailabilityTitle(availability)}
            icon={<AppIcon name="folder-closed" />}
            {...content}
          />
        )}
      </Card>
    </>
  );
}
