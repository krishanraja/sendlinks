-- Byte ranges: the last view a limit allows plays through.
--
-- A link with a view limit is exhausted the moment its last allowed view is spent, and that is the
-- first piece of the file. Every later piece was then refused 410, so the last allowed viewer got a
-- video that stopped after its first piece (a PDF read in pieces breaks the same way). A piece is part
-- of a view already paid for, so an exhausted link now serves later pieces while an open is under 30
-- minutes old, the rule an active link already follows.
--
-- What still holds: an exhausted link never opens again (sendlinks.open_link is unchanged);
-- continuations never spend or count a view; read-once and password links stay whole file, one spend;
-- revoked, expired and locked links give out nothing at once; past the 30 minutes an exhausted link
-- gives out nothing.

create or replace function sendlinks.continue_link(
  p_token      text,
  p_ip_sha256  text default null,
  p_user_agent text default null
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_link   sendlinks.links;
  v_state  text;
begin
  select * into v_link from sendlinks.links
   where token_sha256 = sendlinks.sha256_hex(coalesce(p_token, ''));
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;

  -- Read-once, password and non-file links never continue: the caller serves them as before.
  if v_link.kind <> 'file' or v_link.password_hash is not null or v_link.max_views = 1 then
    return jsonb_build_object('ok', false, 'reason', 'whole_file_only');
  end if;

  v_state := sendlinks.link_state(v_link);
  if v_state not in ('active', 'exhausted') then
    return jsonb_build_object('ok', false, 'reason', v_state);
  end if;

  if not exists (
    select 1 from sendlinks.events e
     where e.link_id = v_link.id
       and e.kind = 'opened'
       and e.at > now() - interval '30 minutes'
  ) then
    return jsonb_build_object('ok', false, 'reason',
      case v_state when 'exhausted' then 'exhausted' else 'no_recent_view' end);
  end if;

  return jsonb_build_object(
    'ok', true, 'continued', true, 'link_id', v_link.id, 'kind', v_link.kind,
    'title', v_link.title, 'bucket', v_link.storage_bucket, 'path', v_link.storage_path,
    'file_name', v_link.file_name, 'content_type', v_link.content_type, 'bytes', v_link.bytes,
    'views', v_link.view_count, 'max_views', v_link.max_views, 'expires_at', v_link.expires_at);
end $$;
