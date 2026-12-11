-- 用户头像：存钉钉返回的 avatarUrl，前端优先用它显示，取不到再回退到原来的头像编号
ALTER TABLE wb_users ADD COLUMN IF NOT EXISTS avatar_url TEXT;

COMMENT ON COLUMN wb_users.avatar_url IS '钉钉头像 URL（钉钉 OAuth 回调时写入）；为空时前端回退到 wb_users.img 的占位头像';
