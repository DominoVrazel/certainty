import React from "react";

import {
  Html,
  Head,
  Body,
  Container,
  Heading,
  Text,
  Button,
  Section,
  Row,
} from "@react-email/components";

/**
 * The resort hears that a club has cancelled.
 *
 * Built from the "new booking" mail beside it, on purpose: the resort reads
 * both, and they should look like two sentences from the same place. A
 * cancellation sent the resort nothing at all until a club asked why — the
 * mail went to the clubs on the training and the resort found out by
 * looking at the calendar.
 */
interface ReservationCancelledProps {
  userFirstName: string;
  userSecondName: string;
  userTelNumber: string;
  userEmail: string;
  course: string;
  date: string;
  startTime: string;
  endTime: string;
  lineNumber: number;
  baseUrl: string;
  discipline: string;
  category: string;
  /** False when the club was the last one on it, so the slot is free again. */
  trainingRemains?: boolean;
}

export function ReservationCancelled({
  userFirstName,
  userSecondName,
  userTelNumber,
  userEmail,
  course,
  date,
  startTime,
  endTime,
  lineNumber,
  baseUrl,
  discipline,
  category,
  trainingRemains,
}: ReservationCancelledProps) {
  return (
    <Html>
      <Head>
        <style>
          {`
              body {
             
                display: flex;
                flex-direction: column;
                align-items: center;
                justify-content: center;
                font-family: Helvetica, sans-serif;
                margin: 0;
                padding: 0;
                background-color: #ececec;
              }
              
              .container {
                width: 100%;
                max-width: 500px;
                padding: 20px;
                margin: 0 auto;
                background-color: #ffffff;
                border-radius: 8px;
                box-shadow: 0px 6px 5px rgba(0, 0, 0, 0.356);
              }
  
              .heading {
                padding-top: 15px;
                text-align: center;
                color: #333;
                font-size: 2rem;
                font-weight: bold;
              }
  
              .section-text {
                color: #B22222; 
                font-weight: 500; 
                text-align: center;
                font-size: 1rem;
           
              }
  
              .content {
                color: #333;
                font-weight: 500;
                width: 80%;
                margin: 0 auto;
                text-align: left;
                font-size: 0.9rem;
              }
  
              .text-center {
                text-align: center;
                font-size: 1.7rem;
                font-weight: bold;
                margin-bottom: 1vw;
              }

              .button-container {
                display: flex !important;
                justify-content: center !important;
                margin-top: 1vw;
              }
  
              .view-button {
                background-color: #1c7adf !important; 
                color: #fff !important;
                text-decoration: none !important;
             
                padding-top: 0.9rem !important;
                padding-bottom: 0.9rem !important;
                padding-left: 1rem !important;
                padding-right: 1rem !important;

                border-radius: 10px !important;
                font-weight: bold !important;
                text-align: center !important;
                margin-left: auto !important;
                margin-right: auto !important;
           
              }
  
              .view-button:hover {
                background-color: #2187f5;
              }
            `}
        </style>
      </Head>
      <Body>
        <Container className="container">
          <Heading className="heading">Ahoj, Admin</Heading>
          <Text>
            <Section className="section-text">
              <h2>
                Na stránke pre rezerváciu tréningov<br></br>
                {trainingRemains
                  ? " KLUB ZRUŠIL SVOJU ÚČASŤ."
                  : " BOLA ZRUŠENÁ REZERVÁCIA."}
              </h2>
            </Section>
            <Container className="content">
              <h2 className="text-center">Detail zrušenia:</h2>
              <p>
                Užívateľ{" "}
                <b>
                  {userFirstName} {userSecondName}
                </b>{" "}
                {trainingRemains
                  ? "sa odhlásil z tréningu. Ostatné kluby na ňom zostávajú."
                  : "zrušil svoju rezerváciu. Termín je opäť voľný."}
              </p>
              <p>
                Kontakt: <b>{userTelNumber}</b>, Email: <b>{userEmail}</b>.
              </p>
              <p>
                Disciplína: <b>{discipline}</b>, Kategória: <b>{category}</b>.
              </p>
              <p>
                Zjazdovka: <b>{course}</b> na deň: <b>{date}</b> v trati:{" "}
                <b>{lineNumber}</b>.
              </p>
              <p>
                V čase od: <b>{startTime}</b> do: <b>{endTime}</b>.
              </p>
            </Container>
          </Text>

          {/* Only while there is something left to open: a training the
              last club left is deleted, and the link would 404. */}
          {trainingRemains && baseUrl ? (
            <div className="button-container">
              <Button href={baseUrl} className="view-button">
                ZOBRAZIŤ REZERVÁCIU
              </Button>
            </div>
          ) : null}
        </Container>
      </Body>
    </Html>
  );
}

export default ReservationCancelled;
