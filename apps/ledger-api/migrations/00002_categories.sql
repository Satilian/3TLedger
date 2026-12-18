-- +goose Up
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE TABLE categories (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 owner_id uuid,
 catalog_key text UNIQUE,
 type text NOT NULL CHECK(type IN ('expense','income')),
 name varchar(120) NOT NULL CHECK(btrim(name)<>''),
 icon text NOT NULL,
 color text NOT NULL,
 starter boolean NOT NULL DEFAULT false,
 CHECK ((owner_id IS NULL) = (catalog_key IS NOT NULL)),
 CHECK (NOT starter OR owner_id IS NULL)
);
CREATE TABLE category_translations (
 category_id uuid REFERENCES categories NOT NULL,
 locale text NOT NULL,
 name varchar(120) NOT NULL,
 PRIMARY KEY(category_id,locale)
);
CREATE TABLE user_categories (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL,
 category_id uuid REFERENCES categories NOT NULL,
 name varchar(120), icon text, color text,
 sort_order integer NOT NULL DEFAULT 0,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 archived_at timestamptz,
 UNIQUE(user_id,category_id)
);
CREATE TABLE category_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 user_category_id uuid REFERENCES user_categories NOT NULL,
 actor_id uuid NOT NULL, event_type text NOT NULL,
 previous_state jsonb, new_state jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX category_lookup ON categories USING gin(lower(name) gin_trgm_ops);
CREATE INDEX translation_lookup ON category_translations USING gin(lower(name) gin_trgm_ops);
CREATE INDEX personal_lookup ON user_categories USING gin(lower(name) gin_trgm_ops);

WITH seed(key,en,ru,icon,color,kind,starter) AS (VALUES
('housing', 'Housing', 'Жильё', 'house', 'indigo', 'expense', True),
('groceries', 'Groceries', 'Продукты', 'shopping-cart', 'green', 'expense', True),
('food-and-dining', 'Food & Dining', 'Кафе и рестораны', 'utensils', 'amber', 'expense', True),
('transportation', 'Transportation', 'Транспорт', 'car', 'red', 'expense', True),
('health', 'Health', 'Здоровье', 'heart', 'slate', 'expense', True),
('shopping', 'Shopping', 'Покупки', 'shopping-bag', 'teal', 'expense', True),
('entertainment', 'Entertainment', 'Развлечения', 'film', 'indigo', 'expense', True),
('other-expenses', 'Other expenses', 'Прочие расходы', 'tag', 'green', 'expense', True),
('salary', 'Salary', 'Зарплата', 'briefcase', 'amber', 'income', True),
('freelance', 'Freelance', 'Подработка', 'laptop', 'red', 'income', True),
('gifts', 'Gifts', 'Подарки', 'gift', 'slate', 'income', True),
('other-income', 'Other income', 'Прочие доходы', 'wallet', 'teal', 'income', True),
('utilities', 'Utilities', 'Коммунальные услуги', 'zap', 'indigo', 'expense', False),
('phone', 'Phone', 'Связь', 'phone', 'green', 'expense', False),
('internet', 'Internet', 'Интернет', 'wifi', 'amber', 'expense', False),
('subscriptions', 'Subscriptions', 'Подписки', 'calendar', 'red', 'expense', False),
('taxi', 'Taxi', 'Такси', 'car', 'slate', 'expense', False),
('fuel', 'Fuel', 'Топливо', 'fuel', 'teal', 'expense', False),
('car-maintenance', 'Car maintenance', 'Обслуживание автомобиля', 'wrench', 'indigo', 'expense', False),
('education', 'Education', 'Образование', 'book', 'green', 'expense', False),
('sports', 'Sports', 'Спорт', 'bike', 'amber', 'expense', False),
('travel', 'Travel', 'Путешествия', 'plane', 'red', 'expense', False),
('clothing', 'Clothing', 'Одежда', 'shirt', 'slate', 'expense', False),
('children', 'Children', 'Дети', 'baby', 'teal', 'expense', False),
('pets', 'Pets', 'Питомцы', 'paw-print', 'indigo', 'expense', False),
('insurance', 'Insurance', 'Страхование', 'shield', 'green', 'expense', False),
('taxes', 'Taxes', 'Налоги', 'receipt', 'amber', 'expense', False),
('charity', 'Charity', 'Благотворительность', 'heart', 'red', 'expense', False),
('bonuses', 'Bonuses', 'Премии', 'gift', 'slate', 'income', False),
('business', 'Business', 'Бизнес', 'briefcase', 'teal', 'income', False),
('dividends', 'Dividends', 'Дивиденды', 'chart-line', 'indigo', 'income', False),
('interest', 'Interest', 'Проценты по вкладам', 'landmark', 'green', 'income', False),
('rental-income', 'Rental income', 'Сдача в аренду', 'house', 'amber', 'income', False),
('pension', 'Pension', 'Пенсия', 'wallet', 'red', 'income', False),
('scholarships', 'Scholarships', 'Стипендия', 'book', 'slate', 'income', False),
('benefits', 'Benefits', 'Пособия', 'wallet', 'teal', 'income', False)
), inserted AS (
 INSERT INTO categories(catalog_key,name,icon,color,type,starter)
 SELECT key,en,icon,color,kind,starter FROM seed RETURNING id,catalog_key
)
INSERT INTO category_translations SELECT id,'ru',ru FROM inserted JOIN seed ON key=catalog_key;

-- +goose Down
DROP TABLE category_events,user_categories,category_translations,categories;
-- pg_trgm may also be used by other schemas.
