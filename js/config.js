// Настройки Supabase. Пусто — сайт работает в демо-режиме (данные только в этом браузере).
// Для настоящей версии: создать проект Supabase, выполнить schema.sql, завести одного
// пользователя (Authentication → Users) с общим паролем и вписать сюда его почту.
export default {
  supabaseUrl: 'https://fuqkxhgyrmtbsuofmlqu.supabase.co',
  supabaseAnonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZ1cWt4aGd5cm10YnN1b2ZtbHF1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTc2OTEwMTMsImV4cCI6MjExMzI2NzAxM30.9ZIHBK0yoEt8T-jJmwzlKt18G5R8XRrqiD7kpZBinAw',
  sharedEmail: 'nashi-mesta@shared.local', // почта общего аккаунта; пароль вводится на экране входа
};
