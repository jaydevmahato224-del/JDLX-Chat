"""Group-only actions. The caller holds the write transaction and verifies membership."""
import re
import secrets
import time


class GroupActionError(ValueError):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def _visible_message(cursor, room_id, uid, message_id):
    cursor.execute(
        """SELECT 1 FROM official_chat_messages m
           LEFT JOIN official_chat_room_clears c ON c.room_id=m.room_id AND c.user_id=?
           WHERE m.room_id=? AND m.id=? AND m.id>COALESCE(c.cleared_upto_id,0)
             AND COALESCE(m.deleted,0)=0 AND m.message_type!='deleted'
             AND NOT EXISTS (SELECT 1 FROM chat_message_hides WHERE message_id=m.id AND user_id=?)""",
        (uid, room_id, message_id, uid),
    )
    return cursor.fetchone() is not None


def record_group_event(cursor, room_id, kind):
    """Server-selected codes only. Never copy message text, votes or personal preferences."""
    cursor.execute("INSERT INTO official_chat_group_events(room_id,kind) VALUES (?,?)", (room_id, kind))
    cursor.execute(
        """DELETE FROM official_chat_group_events WHERE room_id=? AND id <= (
             SELECT id FROM official_chat_group_events WHERE room_id=? ORDER BY id DESC LIMIT 1 OFFSET 24
           )""", (room_id, room_id)
    )


def group_tools(cursor, room_id, uid):
    cursor.execute("SELECT * FROM official_chat_group_tools WHERE room_id=?", (room_id,))
    row = cursor.fetchone()
    cursor.execute(
        """SELECT e.id, e.kind, e.created_at FROM official_chat_group_events e
           WHERE e.room_id=? AND e.id>COALESCE((SELECT cleared_upto_event_id FROM official_chat_room_clears
                                              WHERE room_id=? AND user_id=?),0) ORDER BY e.id""",
        (room_id, room_id, uid)
    )
    result = {'pin': None, 'poll': None, 'events': [dict(event) for event in cursor.fetchall()]}
    if not row:
        return result
    now = int(time.time())
    if row['pin_id'] and row['pin_until'] > now and _visible_message(cursor, room_id, uid, row['pin_id']):
        result['pin'] = {'id': row['pin_id'], 'until': row['pin_until']}
    if row['poll_id']:
        # No voter names or individual choices in group responses.
        cursor.execute(
            """SELECT poll_choice, COUNT(*) AS votes, MAX(user_id=?) AS mine
               FROM official_chat_group_members
               WHERE room_id=? AND poll_id=? AND poll_choice IS NOT NULL GROUP BY poll_choice""",
            (uid, room_id, row['poll_id']),
        )
        counts = [0] * row['poll_size']
        mine = None
        for item in cursor.fetchall():
            counts[item['poll_choice']] = item['votes']
            if item['mine']:
                mine = item['poll_choice']
        result['poll'] = {
            'id': row['poll_id'], 'creator_id': row['poll_creator'],
            'payload': row['poll_payload'], 'until': row['poll_until'],
            'closed': row['poll_until'] <= now, 'counts': counts, 'mine': mine,
        }
    return result


def _deadline(data):
    hours = data.get('hours', 24)
    if type(hours) is not int or hours not in (1, 24, 168, 720):
        raise GroupActionError('Choose a valid duration')
    return int(time.time()) + hours * 3600


def apply_group_action(cursor, room, uid, data):
    room_id = room['id']
    admin = room['group_role'] in ('admin', 'creator')
    action = data.get('action')
    if action == 'tag':
        tag = data.get('tag')
        if not isinstance(tag, str) or len(tag.strip()) > 24 or not all(c.isprintable() for c in tag):
            raise GroupActionError('Use up to 24 characters for your tag')
        tag = ' '.join(tag.split())
        if tag.casefold() in ('admin', 'creator', 'owner', 'moderator', 'group admin'):
            raise GroupActionError('Choose a personal tag instead of a group permission')
        cursor.execute("UPDATE official_chat_group_members SET member_tag=? WHERE room_id=? AND user_id=?",
                       (tag, room_id, uid))
    elif action == 'transfer':
        if room['user_id'] != uid:
            raise GroupActionError('Only the group owner can transfer ownership', 403)
        target = data.get('user_id')
        if type(target) is not int or target <= 0 or target == uid or target > 2**53-1:
            raise GroupActionError('Choose another admin')
        cursor.execute(
            """UPDATE official_chat_rooms SET user_id=? WHERE id=? AND user_id=?
               AND EXISTS (SELECT 1 FROM official_chat_group_members
                           WHERE room_id=? AND user_id=? AND role='admin')""",
            (target, room_id, uid, room_id, target),
        )
        if cursor.rowcount != 1:
            raise GroupActionError('Choose a current admin in this group', 409)
        cursor.execute(
            "UPDATE official_chat_group_members SET role='admin' WHERE room_id=? AND user_id=? AND role='creator'",
            (room_id, uid),
        )
        cursor.execute(
            """INSERT INTO official_chat_notifications (user_id,room_id,title,message)
               VALUES (?,?,'Group ownership transferred','You are now the group owner.')""", (target, room_id)
        )
    elif action in ('pin', 'unpin'):
        if not admin:
            raise GroupActionError('Only group admins can manage pinned messages', 403)
        mid = data.get('message_id')
        if type(mid) is not int or not 0 < mid < 2**53:
            raise GroupActionError('Choose a message')
        if action == 'unpin':
            cursor.execute("UPDATE official_chat_group_tools SET pin_id=NULL,pin_until=NULL WHERE room_id=? AND pin_id=?",
                           (room_id, mid))
            if not cursor.rowcount:
                raise GroupActionError('The pinned message has changed', 409)
        else:
            if not _visible_message(cursor, room_id, uid, mid):
                raise GroupActionError('Message unavailable', 404)
            cursor.execute(
                """INSERT INTO official_chat_group_tools (room_id,pin_id,pin_until) VALUES (?,?,?)
                   ON CONFLICT(room_id) DO UPDATE SET pin_id=excluded.pin_id,pin_until=excluded.pin_until""",
                (room_id, mid, _deadline(data)),
            )
    elif action == 'poll':
        if room.get('only_admins_post') and not admin:
            raise GroupActionError('Only admins can start polls here', 403)
        size = data.get('size')
        payload = data.get('payload')
        if type(size) is not int or not 2 <= size <= 8:
            raise GroupActionError('Choose between 2 and 8 answers')
        if not isinstance(payload, str) or not re.fullmatch(r'enc:v1:aad:[0-9a-f]{24}:(?:[0-9a-f]{2}){17,4096}', payload):
            raise GroupActionError('Invalid encrypted poll')
        cursor.execute(
            """INSERT INTO official_chat_group_tools
               (room_id,poll_id,poll_creator,poll_payload,poll_size,poll_until)
               VALUES (?,?,?,?,?,?) ON CONFLICT(room_id) DO UPDATE SET
               poll_id=excluded.poll_id,poll_creator=excluded.poll_creator,
               poll_payload=excluded.poll_payload,poll_size=excluded.poll_size,poll_until=excluded.poll_until
               WHERE poll_until IS NULL OR poll_until<=?""",
            (room_id, secrets.token_hex(12), uid, payload, size, _deadline(data), int(time.time())),
        )
        if not cursor.rowcount:
            raise GroupActionError('A poll is already open', 409)
    elif action in ('vote', 'close_poll'):
        cursor.execute("SELECT * FROM official_chat_group_tools WHERE room_id=?", (room_id,))
        poll = cursor.fetchone()
        now = int(time.time())
        if not poll or not poll['poll_id'] or poll['poll_id'] != data.get('poll_id') or poll['poll_until'] <= now:
            raise GroupActionError('This poll has ended or changed', 409)
        if action == 'close_poll':
            if not admin and poll['poll_creator'] != uid:
                raise GroupActionError('Only the poll author or an admin can close this poll', 403)
            cursor.execute("UPDATE official_chat_group_tools SET poll_until=? WHERE room_id=?", (now, room_id))
        else:
            choice = data.get('choice', -1)
            if choice is not None and (type(choice) is not int or not 0 <= choice < poll['poll_size']):
                raise GroupActionError('Choose a valid option')
            cursor.execute(
                """UPDATE official_chat_group_members SET poll_id=?,poll_choice=?
                   WHERE room_id=? AND user_id=?""", (poll['poll_id'], choice, room_id, uid),
            )
    else:
        raise GroupActionError('Unknown group action')
