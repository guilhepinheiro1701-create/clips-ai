import { CheckCircle2, CircleDashed, Loader2, XCircle } from 'lucide-react';
import { Badge } from '@/components/ui/badge';

const PROJECT_STATUS = {
  DRAFT: { label: 'Draft', variant: 'muted' as const, icon: CircleDashed },
  PROCESSING: { label: 'Processing', variant: 'default' as const, icon: Loader2 },
  READY: { label: 'Ready', variant: 'success' as const, icon: CheckCircle2 },
  FAILED: { label: 'Failed', variant: 'destructive' as const, icon: XCircle },
};

const CLIP_STATUS = {
  DRAFT: { label: 'Draft', variant: 'muted' as const, icon: CircleDashed },
  READY: { label: 'Ready', variant: 'secondary' as const, icon: CheckCircle2 },
  RENDERING: { label: 'Rendering', variant: 'default' as const, icon: Loader2 },
  RENDERED: { label: 'Rendered', variant: 'success' as const, icon: CheckCircle2 },
  FAILED: { label: 'Failed', variant: 'destructive' as const, icon: XCircle },
};

export function ProjectStatusBadge({ status }: { status: string }) {
  const config = PROJECT_STATUS[status as keyof typeof PROJECT_STATUS] ?? PROJECT_STATUS.DRAFT;
  const Icon = config.icon;
  return (
    <Badge variant={config.variant}>
      <Icon className={status === 'PROCESSING' ? 'animate-spin' : ''} />
      {config.label}
    </Badge>
  );
}

export function ClipStatusBadge({ status }: { status: string }) {
  const config = CLIP_STATUS[status as keyof typeof CLIP_STATUS] ?? CLIP_STATUS.DRAFT;
  const Icon = config.icon;
  return (
    <Badge variant={config.variant}>
      <Icon className={status === 'RENDERING' ? 'animate-spin' : ''} />
      {config.label}
    </Badge>
  );
}
