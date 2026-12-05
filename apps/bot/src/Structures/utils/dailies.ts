import { DailyType } from "@prisma/client";
import * as undici from "undici";

export type JokeTypes =
    | "general"
    | "knock-knock"
    | "programming"
    | "dad";

export interface Joke {
    id: number;
    type: JokeTypes;
    setup: string;
    punchline: string;
}

export type Affirmation = {
    affirmation: string;
};

export type Quote = {
    author: string;
    quote: string;
};

export type Fact = {
    id: string;
    text: string;
    source: string;
    source_url: string;
    language: string;
    permalink: string;
}

export type Meme = {
    title: string;
    imageUrl: string;
    author: string;
    authorAvatar: string;
    subreddit: string;
    postLink: string;
    ups: number;
    nsfw: boolean;
    spoiler: boolean;
};

export type ReturnType<T extends DailyType> =
    T extends 'JOTD' ? Joke :
    T extends 'AFFIRMATION' ? Affirmation :
    T extends 'QOTD' ? Quote :
    T extends 'FOTD' ? Fact :
    T extends 'MEME' ? Meme : never;

type MemeResponse = {
    title: string;
    url: string;
    author: string;
    subreddit: string;
    postLink: string;
    ups: number;
    nsfw: boolean;
    spoiler: boolean;
};

export const request = async <T extends DailyType>(reqType: T, jokeType?: JokeTypes): Promise<ReturnType<T>> => {
    let url: string;
    switch (reqType) {
        case 'JOTD':
            url = jokeType
                ? `https://official-joke-api.appspot.com/jokes/${jokeType}/random`
                : `https://official-joke-api.appspot.com/random_joke`;
            break;
        case 'AFFIRMATION':
            url = `https://www.affirmations.dev/`;
            break;
        case 'QOTD':
            url = `https://motivational-spark-api.vercel.app/api/quotes/random`;
            break;
        case 'FOTD':
            url = `https://uselessfacts.jsph.pl/api/v2/facts/today`;
            break;
        case 'MEME':
            url = `https://meme-api.com/gimme/memes`;
            break;
        default:
            throw new Error(`Unsupported request type: ${reqType}`);
    }

    const response = await undici.request(url);
    const data = JSON.parse(await response.body.text());
    if (reqType === 'MEME') {
        const post = data as MemeResponse;
        return {
            title: post.title,
            imageUrl: post.url,
            author: post.author,
            authorAvatar: `https://api.dicebear.com/7.x/bottts/svg?seed=${encodeURIComponent(post.author)}`,
            subreddit: `r/${post.subreddit}`,
            postLink: post.postLink,
            ups: post.ups,
            nsfw: post.nsfw,
            spoiler: post.spoiler
        } as ReturnType<T>;
    }
    return data as ReturnType<T>;
};

export const getRandomJokeByType = async (type: JokeTypes): Promise<Joke> => {
    const response = await undici.request(`https://official-joke-api.appspot.com/jokes/${type}/random`);
    const data = await response.body.text();
    return JSON.parse(data);
}

export const getRandomJoke = async (): Promise<Joke> => {
    const response = await undici.request(`https://official-joke-api.appspot.com/random_joke`);
    const data = await response.body.text();
    return JSON.parse(data);
}

export const getAffirmation = async (): Promise<Affirmation> => {
    const response = await undici.request(`https://www.affirmations.dev/`);
    const data = await response.body.text();
    return JSON.parse(data);
}

export const getQuote = async (): Promise<Quote> => {
    const response = await undici.request(`https://motivational-spark-api.vercel.app/api/quotes/random`);
    const data = await response.body.text();
    return JSON.parse(data);
}

export const getTodaysUselessFact = async (): Promise<Fact> => {
    const response = await undici.request(`https://uselessfacts.jsph.pl/api/v2/facts/today`);
    const data = await response.body.text();
    return JSON.parse(data);
}

export const getRandomUselessFact = async (): Promise<Fact> => {
    const response = await undici.request(`https://uselessfacts.jsph.pl/api/v2/facts/random`);
    const data = await response.body.text();
    return JSON.parse(data);
}

export const getRandomMeme = async (): Promise<Meme> => {
    const { statusCode, body } = await undici.request(`https://meme-api.com/gimme/memes`);
    if (statusCode !== 200) {
        throw new Error(`Failed to fetch meme: ${statusCode}`);
    };
    const post = await body.json();
    const postData = post as {
        title: string;
        url: string;
        author: string;
        authorAvatar: string;
        subreddit: string;
        postLink: string;
        ups: number;
        nsfw: boolean;
        spoiler: boolean;
    }

    const authorAvatar = `https://api.dicebear.com/7.x/bottts/svg?seed=${encodeURIComponent(postData.author)}`;
    const meme = {
        title: postData.title,
        imageUrl: postData.url,
        author: postData.author,
        authorAvatar,
        subreddit: `r/${postData.subreddit}`,
        postLink: postData.postLink,
        ups: postData.ups,
        nsfw: postData.nsfw,
        spoiler: postData.spoiler
    }
    return meme;
};

export const getTaskName = (type: DailyType) => {
    switch (type) {
        case "AFFIRMATION":
            return "Affirmation";
        case "FOTD":
            return "Fact of the Day";
        case "JOTD":
            return "Joke of the Day";
        case "QOTD":
            return "Quote of the Day";
        case "MEME":
            return "Meme of the Day";
        default:
            return "Unknown";
    }
}