import { useCallback, useEffect, useState } from 'react';
import { UserPlus, Users } from 'lucide-react';
import Card from '../ui/Card';
import Button from '../ui/Button';
import Input from '../ui/Input';
import Badge from '../ui/Badge';
import EmptyState from '../ui/EmptyState';
import Skeleton from '../ui/Skeleton';
import { useToast } from '../ui/Toast';
import { extractApiError, projectsApi } from '../../lib/api';
import { canAdmin, roleLabel } from '../../lib/analyticsCharts';
import type { ProjectInviteRow, ProjectMemberRow, ProjectRole } from '../../types';

const ROLES: ProjectRole[] = ['VIEWER', 'DEPLOYER', 'ADMIN'];

export default function TeamPanel({
  projectId,
  role,
}: {
  projectId: string;
  role?: string | null;
}) {
  const { success, error: toastError } = useToast();
  const admin = canAdmin(role);
  const [owner, setOwner] = useState<ProjectMemberRow | null>(null);
  const [members, setMembers] = useState<ProjectMemberRow[]>([]);
  const [invites, setInvites] = useState<ProjectInviteRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [username, setUsername] = useState('');
  const [inviteRole, setInviteRole] = useState<ProjectRole>('VIEWER');
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(() => {
    setError('');
    setLoading(true);
    projectsApi
      .members(projectId)
      .then((res) => {
        const data = res.data as {
          owner: ProjectMemberRow;
          members: ProjectMemberRow[];
          invites: ProjectInviteRow[];
        };
        setOwner(data.owner);
        setMembers(data.members);
        setInvites(data.invites);
      })
      .catch((err) => setError(extractApiError(err, 'Could not load the team.')))
      .finally(() => setLoading(false));
  }, [projectId]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleInvite(): Promise<void> {
    if (!username.trim()) return;
    setSaving(true);
    try {
      await projectsApi.inviteMember(projectId, username.trim(), inviteRole);
      success(`Invite sent to ${username.trim()}`);
      setUsername('');
      load();
    } catch (err) {
      toastError(extractApiError(err, 'Could not send that invite.'));
    } finally {
      setSaving(false);
    }
  }

  async function handleRole(memberId: string, next: ProjectRole): Promise<void> {
    setBusyId(memberId);
    try {
      await projectsApi.changeMemberRole(projectId, memberId, next);
      success('Role updated');
      load();
    } catch (err) {
      toastError(extractApiError(err, 'Could not change that role.'));
    } finally {
      setBusyId(null);
    }
  }

  async function handleRevoke(memberId: string): Promise<void> {
    setBusyId(memberId);
    try {
      await projectsApi.revokeMember(projectId, memberId);
      success('Access revoked');
      load();
    } catch (err) {
      toastError(extractApiError(err, 'Could not revoke access.'));
    } finally {
      setBusyId(null);
    }
  }

  if (loading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-24" />
        <Skeleton className="h-16" />
      </div>
    );
  }

  if (error) {
    return (
      <EmptyState
        icon={<Users size={24} />}
        title="Team did not load"
        description={error}
        action={
          <Button variant="secondary" onClick={load}>
            Retry
          </Button>
        }
      />
    );
  }

  return (
    <div className="space-y-4">
      {admin && (
        <Card>
          <p className="text-sm font-semibold text-ink mb-3">Invite by Pi username</p>
          <Input
            label="Pi username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="pioneername"
            autoCapitalize="none"
          />
          <div className="flex gap-2 mt-3">
            {ROLES.map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setInviteRole(r)}
                className={`flex-1 min-h-[44px] rounded-xl text-xs font-medium border ${
                  inviteRole === r
                    ? 'bg-cherry-500/20 border-cherry-500 text-ink'
                    : 'bg-surface-800 border-surface-600 text-ink-mut'
                }`}
              >
                {roleLabel(r)}
              </button>
            ))}
          </div>
          <Button
            className="w-full mt-4"
            leftIcon={<UserPlus size={16} />}
            isLoading={saving}
            disabled={!username.trim()}
            onClick={() => void handleInvite()}
          >
            Send invite
          </Button>
        </Card>
      )}

      <div className="space-y-2">
        {owner && (
          <Card>
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-ink truncate">{owner.piUsername}</p>
                <p className="text-xs text-ink-mut">Owner</p>
              </div>
              <Badge variant="premium">Admin</Badge>
            </div>
          </Card>
        )}

        {members.length === 0 && invites.length === 0 ? (
          <EmptyState
            icon={<Users size={24} />}
            title="No collaborators yet"
            description="Invite a teammate by Pi username to share this project."
          />
        ) : (
          members.map((m) => (
            <Card key={m.id}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-ink truncate">{m.piUsername}</p>
                  <p className="text-xs text-ink-mut mt-0.5">
                    {m.status === 'PENDING' ? 'Invite pending' : roleLabel(m.role)}
                  </p>
                </div>
                <Badge variant={m.status === 'PENDING' ? 'warning' : 'success'} dot>
                  {m.status === 'PENDING' ? 'Pending' : 'Active'}
                </Badge>
              </div>
              {admin && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {ROLES.map((r) => (
                    <button
                      key={r}
                      type="button"
                      disabled={busyId === m.id || m.role === r}
                      onClick={() => void handleRole(m.id, r)}
                      className="min-h-[44px] px-3 rounded-xl text-xs border border-surface-600 text-ink-mut hover:text-ink disabled:opacity-40"
                    >
                      {roleLabel(r)}
                    </button>
                  ))}
                  <Button
                    size="sm"
                    variant="danger"
                    disabled={busyId === m.id}
                    onClick={() => void handleRevoke(m.id)}
                  >
                    Revoke
                  </Button>
                </div>
              )}
            </Card>
          ))
        )}
      </div>
    </div>
  );
}
