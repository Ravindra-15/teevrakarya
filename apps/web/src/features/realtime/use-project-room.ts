import type { PersonRef, PresenceEvent, ProjectEvent } from '@teevrakarya/shared';
import { useEffect, useState } from 'react';
import { getSocket } from '@/lib/realtime';

/**
 * Joins the project's live room while a project page is open and returns who else is here.
 * The server checks access on every join, and again after a role change.
 */
export function useProjectRoom(projectId: string): PersonRef[] {
  const [people, setPeople] = useState<PersonRef[]>([]);

  useEffect(() => {
    const socket = getSocket();
    let active = true;
    const join = () =>
      socket.emit('project:join', projectId, (result) => {
        if (active) setPeople(result.ok ? result.presence.people : []);
      });
    const onPresence = (event: PresenceEvent) => {
      if (event.projectId === projectId) setPeople(event.people);
    };
    const onAccess = (event: ProjectEvent) => {
      if (event.projectId === projectId) join();
    };

    socket.on('connect', join);
    socket.on('presence', onPresence);
    socket.on('access.changed', onAccess);
    socket.on('access.revoked', onAccess);
    if (socket.connected) join();

    return () => {
      active = false;
      socket.off('connect', join);
      socket.off('presence', onPresence);
      socket.off('access.changed', onAccess);
      socket.off('access.revoked', onAccess);
      if (socket.connected) socket.emit('project:leave', projectId);
    };
  }, [projectId]);

  return people;
}
