"""
Скрапер словаря Арабус (arabus.me)
Скачивает все слова словаря Баранова и сохраняет в JSON
"""
import requests
import re
import json
import time
import sys
from html import unescape
from concurrent.futures import ThreadPoolExecutor, as_completed

BASE_URL = "https://arabus.me"
HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7",
}

session = requests.Session()
session.headers.update(HEADERS)

all_words = {}  # id -> word data
failed_urls = []


def clean_text(text):
    """Clean HTML entities and extra whitespace"""
    text = unescape(text)
    text = re.sub(r'\s+', ' ', text).strip()
    return text


def parse_search_page(html):
    """Parse search results page and extract word entries"""
    words = []
    
    # Find all word links: <a href="/word/ID_HASH?w=WORD">...</a>
    # Pattern to match word card links
    pattern = r'<a[^>]*href="(/word/(\d+)_([a-f0-9]+)\?w=([^"]+))"[^>]*>(.*?)</a>'
    matches = re.findall(pattern, html, re.DOTALL)
    
    for href, word_id, word_hash, word_param, content in matches:
        word_id = int(word_id)
        arabic_word = requests.utils.unquote(word_param)
        
        # Clean the content
        text = re.sub(r'<[^>]+>', ' ', content)
        text = clean_text(text)
        
        if word_id not in all_words:
            words.append({
                'id': word_id,
                'hash': word_hash,
                'ar': arabic_word,
                'text': text,
                'url': href
            })
    
    return words


def parse_word_page(html):
    """Parse a single word detail page"""
    words = []
    
    # Same pattern as search - find all word links
    pattern = r'<a[^>]*href="(/word/(\d+)_([a-f0-9]+)\?w=([^"]+))"[^>]*>(.*?)</a>'
    matches = re.findall(pattern, html, re.DOTALL)
    
    for href, word_id, word_hash, word_param, content in matches:
        word_id = int(word_id)
        arabic_word = requests.utils.unquote(word_param)
        
        text = re.sub(r'<[^>]+>', ' ', content)
        text = clean_text(text)
        
        words.append({
            'id': word_id,
            'hash': word_hash,
            'ar': arabic_word,
            'text': text,
            'url': href
        })
    
    return words


def fetch_search(query, retries=3):
    """Fetch search results for a query"""
    url = f"{BASE_URL}/search/{requests.utils.quote(query)}"
    
    for attempt in range(retries):
        try:
            resp = session.get(url, timeout=15)
            if resp.status_code == 200:
                return parse_search_page(resp.text)
            elif resp.status_code == 429:
                time.sleep(2 ** attempt)
            else:
                return []
        except Exception as e:
            if attempt < retries - 1:
                time.sleep(1)
            else:
                failed_urls.append(url)
                return []
    
    return []


def fetch_word_page(word_url, retries=3):
    """Fetch a word detail page to find related words"""
    url = f"{BASE_URL}{word_url}" if word_url.startswith('/') else word_url
    
    for attempt in range(retries):
        try:
            resp = session.get(url, timeout=15)
            if resp.status_code == 200:
                return parse_word_page(resp.text)
            elif resp.status_code == 429:
                time.sleep(2 ** attempt)
            else:
                return []
        except Exception as e:
            if attempt < retries - 1:
                time.sleep(1)
            else:
                failed_urls.append(url)
                return []
    
    return []


def add_words(words):
    """Add words to the global dictionary, avoiding duplicates"""
    new_count = 0
    for w in words:
        if w['id'] not in all_words:
            all_words[w['id']] = w
            new_count += 1
    return new_count


def save_progress(filename="dictionary_raw.json"):
    """Save current progress"""
    with open(filename, 'w', encoding='utf-8') as f:
        json.dump(list(all_words.values()), f, ensure_ascii=False, indent=None)
    print(f"  [Saved {len(all_words)} words to {filename}]")


def main():
    print("=" * 60)
    print("  Арабус Dictionary Scraper")
    print("  Словарь Баранова — arabus.me")
    print("=" * 60)
    
    # --- Phase 1: Search by Arabic letters ---
    print("\n[Phase 1] Searching by Arabic letters...")
    
    arabic_letters = list("ابتثجحخدذرزسشصضطظعغفقكلمنهويءةى")
    
    for i, letter in enumerate(arabic_letters):
        words = fetch_search(letter)
        new = add_words(words)
        print(f"  Letter '{letter}' ({i+1}/{len(arabic_letters)}): found {len(words)} results, {new} new. Total: {len(all_words)}")
        time.sleep(0.3)
    
    save_progress()
    
    # --- Phase 2: Search by Russian common words ---
    print("\n[Phase 2] Searching by Russian words...")
    
    russian_queries = [
        # Common dictionary words
        "книга", "дом", "вода", "земля", "небо", "огонь", "человек", "мужчина", "женщина",
        "ребёнок", "сын", "дочь", "отец", "мать", "брат", "сестра", "друг", "враг",
        "день", "ночь", "утро", "вечер", "год", "месяц", "неделя", "час", "время",
        "рука", "нога", "голова", "глаз", "ухо", "рот", "нос", "сердце", "душа",
        "город", "деревня", "страна", "народ", "государство", "война", "мир",
        "большой", "маленький", "новый", "старый", "красивый", "хороший", "плохой",
        "белый", "чёрный", "красный", "зелёный", "синий", "жёлтый",
        "идти", "ходить", "бежать", "стоять", "сидеть", "лежать", "спать",
        "есть", "пить", "говорить", "слышать", "видеть", "знать", "думать",
        "писать", "читать", "учить", "работать", "делать", "любить", "хотеть",
        "давать", "брать", "открывать", "закрывать", "входить", "выходить",
        "дерево", "цветок", "гора", "река", "море", "дождь", "ветер", "солнце", "луна", "звезда",
        "путь", "дорога", "мост", "дверь", "окно", "стена", "крыша",
        "еда", "хлеб", "мясо", "молоко", "рыба", "соль", "сахар",
        "одежда", "обувь", "шапка", "рубашка",
        "деньги", "цена", "торговля", "рынок", "магазин",
        "школа", "университет", "наука", "урок", "учитель", "ученик",
        "врач", "болезнь", "лекарство", "больница",
        "закон", "суд", "правительство", "президент", "министр",
        "религия", "бог", "молитва", "мечеть", "церковь",
        "армия", "солдат", "оружие", "победа", "поражение",
        "свобода", "справедливость", "правда", "ложь",
        "радость", "печаль", "страх", "гнев", "надежда",
        "жизнь", "смерть", "рождение", "свадьба",
        "музыка", "песня", "танец", "искусство", "кино", "театр",
        "письмо", "газета", "журнал", "телефон", "компьютер",
        "самолёт", "корабль", "поезд", "машина", "автобус",
        "нефть", "золото", "серебро", "железо", "медь",
        "сад", "поле", "пустыня", "лес", "остров",
        "птица", "рыба", "лошадь", "верблюд", "собака", "кошка", "лев",
        "король", "султан", "халиф", "шейх", "эмир",
        "договор", "союз", "партия", "организация",
        "промышленность", "сельское", "хозяйство", "экономика",
        "история", "культура", "литература", "поэзия", "философия",
        "математика", "физика", "химия", "медицина",
        "север", "юг", "восток", "запад",
        "право", "обязанность", "долг", "ответственность",
        "сила", "слабость", "тяжёлый", "лёгкий",
        "быстрый", "медленный", "высокий", "низкий", "длинный", "короткий",
        "горячий", "холодный", "сухой", "мокрый",
        "богатый", "бедный", "молодой", "пожилой",
        "первый", "последний", "следующий", "предыдущий",
        # Additional common terms
        "глагол", "существительное", "прилагательное",
        "единственное", "множественное", "мужской", "женский",
        "прошедшее", "настоящее", "будущее",
        "падать", "подниматься", "летать", "плавать",
        "строить", "разрушать", "собирать", "разделять",
        "покупать", "продавать", "платить",
        "просить", "отвечать", "спрашивать", "объяснять",
        "начинать", "заканчивать", "продолжать",
        "помогать", "защищать", "нападать",
        "верить", "сомневаться", "надеяться",
        "масло", "уксус", "перец", "мука",
        "кожа", "шерсть", "хлопок", "шёлк",
        "камень", "песок", "глина", "стекло",
        "революция", "независимость", "конституция",
        "посол", "консул", "дипломат",
        "поэт", "писатель", "художник", "учёный",
        "племя", "род", "семья", "община",
    ]
    
    for i, query in enumerate(russian_queries):
        words = fetch_search(query)
        new = add_words(words)
        if new > 0:
            print(f"  '{query}' ({i+1}/{len(russian_queries)}): +{new} new. Total: {len(all_words)}")
        time.sleep(0.2)
        
        if (i + 1) % 50 == 0:
            save_progress()
    
    save_progress()
    
    # --- Phase 3: Follow word detail pages to find related words ---
    print(f"\n[Phase 3] Following word detail pages for related words...")
    
    word_urls = [w['url'] for w in all_words.values()]
    batch_size = 50
    
    for batch_start in range(0, len(word_urls), batch_size):
        batch = word_urls[batch_start:batch_start + batch_size]
        batch_new = 0
        
        for url in batch:
            words = fetch_word_page(url)
            new = add_words(words)
            batch_new += new
            time.sleep(0.15)
        
        current_batch = batch_start // batch_size + 1
        total_batches = (len(word_urls) + batch_size - 1) // batch_size
        print(f"  Batch {current_batch}/{total_batches}: +{batch_new} new. Total: {len(all_words)}")
        
        if batch_new > 0:
            save_progress()
    
    save_progress()
    
    # --- Phase 4: Search by Arabic letter combinations ---
    print(f"\n[Phase 4] Searching by 2-letter Arabic combinations...")
    
    common_roots = list("ابتثجحخدذرزسشصضطظعغفقكلمنهوي")
    combos_done = 0
    total_combos = len(common_roots) * len(common_roots)
    
    for l1 in common_roots:
        for l2 in common_roots:
            combo = l1 + l2
            words = fetch_search(combo)
            new = add_words(words)
            combos_done += 1
            
            if new > 0:
                print(f"  '{combo}' ({combos_done}/{total_combos}): +{new} new. Total: {len(all_words)}")
            
            time.sleep(0.15)
        
        save_progress()
    
    save_progress()
    
    # --- Final: Build optimized dictionary ---
    print(f"\n[Final] Building optimized dictionary...")
    print(f"Total unique words: {len(all_words)}")
    print(f"Failed URLs: {len(failed_urls)}")
    
    # Build the final dictionary JSON
    dictionary = []
    for word_id in sorted(all_words.keys()):
        w = all_words[word_id]
        dictionary.append({
            'id': w['id'],
            'ar': w['ar'],
            't': w['text']  # full text with arabic + translation
        })
    
    with open('dictionary.json', 'w', encoding='utf-8') as f:
        json.dump(dictionary, f, ensure_ascii=False, separators=(',', ':'))
    
    print(f"Saved {len(dictionary)} words to dictionary.json")
    
    # Save a readable version too
    with open('dictionary_readable.json', 'w', encoding='utf-8') as f:
        json.dump(dictionary, f, ensure_ascii=False, indent=2)
    
    print("Done!")


if __name__ == '__main__':
    main()
