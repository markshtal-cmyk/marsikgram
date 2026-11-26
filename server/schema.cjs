// Drizzle ORM schema, intentionally mirrors the forward-only SQLite migrations in db.cjs.
const {sqliteTable,integer,text,primaryKey,uniqueIndex,index} = require('drizzle-orm/sqlite-core');
const users=sqliteTable('users',{
 id:integer('id').primaryKey({autoIncrement:true}),username:text('username').notNull().unique(),
 displayName:text('display_name').notNull(), passwordHash:text('password_hash').notNull(),
 avatar:text('avatar').notNull(),color:text('color').notNull(),isBot:integer('is_bot').notNull().default(0),
 phoneHash:text('phone_hash'),phoneEnc:text('phone_enc'),phoneVisible:integer('phone_visible').notNull().default(0),
 totpSecret:text('totp_secret'),theme:text('theme').notNull().default('midnight'),
 createdAt:text('created_at').notNull().default('CURRENT_TIMESTAMP')
},t=>[uniqueIndex('idx_user_phone').on(t.phoneHash)]);
const chats=sqliteTable('chats',{id:integer('id').primaryKey({autoIncrement:true}),kind:text('kind').notNull(),title:text('title'),createdAt:text('created_at')});
const members=sqliteTable('members',{chatId:integer('chat_id').notNull(),userId:integer('user_id').notNull(),pinned:integer('pinned').notNull().default(0),lastReadId:integer('last_read_id').notNull().default(0)},t=>[primaryKey({columns:[t.chatId,t.userId]})]);
const messages=sqliteTable('messages',{id:integer('id').primaryKey({autoIncrement:true}),chatId:integer('chat_id').notNull(),senderId:integer('sender_id').notNull(),body:text('body').notNull().default(''),kind:text('kind').notNull().default('text'),filename:text('filename'),mime:text('mime'),replyTo:integer('reply_to'),editedAt:text('edited_at'),deletedAt:text('deleted_at'),createdAt:text('created_at')},t=>[index('idx_messages_chat').on(t.chatId,t.id)]);
const contacts=sqliteTable('contacts',{ownerId:integer('owner_id').notNull(),contactId:integer('contact_id').notNull(),createdAt:text('created_at')},t=>[primaryKey({columns:[t.ownerId,t.contactId]})]);
const sessions=sqliteTable('sessions',{tokenHash:text('token_hash').primaryKey(),userId:integer('user_id').notNull(),expiresAt:integer('expires_at').notNull(),createdAt:text('created_at'),lastSeenAt:text('last_seen_at'),userAgent:text('user_agent')});
const reactions=sqliteTable('reactions',{messageId:integer('message_id').notNull(),userId:integer('user_id').notNull(),emoji:text('emoji').notNull()},t=>[primaryKey({columns:[t.messageId,t.userId]})]);
module.exports={users,chats,members,messages,contacts,sessions,reactions};
